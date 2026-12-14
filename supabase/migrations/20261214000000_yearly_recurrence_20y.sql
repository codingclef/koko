-- Yearly recurrence: 20-year end-date cap and default generation horizon
-- (other frequencies keep the 2-year cap and 1-year default).
-- Monthly occurrences clamp to month end instead of skipping short months.
-- Yearly occurrences anchor on the start date, so Feb 29 returns in leap years.
-- Function bodies copied from 20261116000000_calendar_alarm_offsets.sql with
-- only the horizon, monthly clamp, and yearly anchor changes above.

CREATE OR REPLACE FUNCTION create_recurring_series_authorized(
  p_actor_user_id    uuid,
  p_calendar_id      uuid,
  p_title            text,
  p_description      text,
  p_start_at         timestamptz,
  p_end_at           timestamptz,
  p_is_all_day       boolean,
  p_reminder_minutes int[],
  p_freq             text,
  p_interval         int,
  p_days_of_week     int[],
  p_day_of_month     int,
  p_end_date         date,
  p_label_color      text DEFAULT NULL
)
RETURNS TABLE (series_id uuid, event_count int)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_family_id    uuid;
  v_rule_id      uuid;
  v_series_id    uuid;
  v_horizon      date;
  v_start_date   date;
  v_current_date date;
  v_start_time   time;
  v_end_time     time;
  v_count        int := 0;
  v_eff_days     int[];
  v_dow          int;
  v_week_start   date;
  v_dom          int;
  v_occ          date;
  v_step         int;
BEGIN
  SELECT fm.family_id INTO v_family_id
  FROM family_members fm WHERE fm.user_id = p_actor_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'no_family'; END IF;

  IF p_calendar_id IS NOT NULL THEN
    IF NOT (
      EXISTS (SELECT 1 FROM calendars c WHERE c.id = p_calendar_id AND c.family_id = v_family_id)
      AND EXISTS (SELECT 1 FROM calendar_members cm WHERE cm.calendar_id = p_calendar_id AND cm.user_id = p_actor_user_id)
    ) THEN
      RAISE EXCEPTION 'forbidden';
    END IF;
  END IF;

  v_start_date := (p_start_at AT TIME ZONE 'Asia/Tokyo')::date;

  v_horizon := LEAST(
    COALESCE(p_end_date, (v_start_date + (CASE WHEN p_freq = 'yearly' THEN INTERVAL '20 years' ELSE INTERVAL '1 year' END))::date),
    (v_start_date + (CASE WHEN p_freq = 'yearly' THEN INTERVAL '20 years' ELSE INTERVAL '2 years' END))::date
  );

  IF NOT p_is_all_day THEN
    v_start_time := (p_start_at AT TIME ZONE 'UTC')::time;
    v_end_time   := (COALESCE(p_end_at, p_start_at) AT TIME ZONE 'UTC')::time;
  END IF;

  INSERT INTO recurrence_rules (freq, interval, days_of_week, day_of_month, end_date)
  VALUES (p_freq, p_interval, p_days_of_week, p_day_of_month, p_end_date)
  RETURNING id INTO v_rule_id;

  INSERT INTO recurrence_series (
    family_id, calendar_id, title, description, is_all_day,
    start_time, end_time, reminder_minutes, rule_id, created_by
  ) VALUES (
    v_family_id, p_calendar_id, p_title, p_description, p_is_all_day,
    v_start_time, v_end_time, p_reminder_minutes, v_rule_id, p_actor_user_id
  )
  RETURNING id INTO v_series_id;

  IF p_freq = 'daily' THEN
    v_current_date := v_start_date;
    WHILE v_current_date <= v_horizon LOOP
      PERFORM insert_series_event_instance(
        v_series_id, v_family_id, p_actor_user_id, p_calendar_id,
        p_title, p_description, p_is_all_day,
        v_start_time, v_end_time, v_current_date, p_reminder_minutes, p_label_color
      );
      v_count := v_count + 1;
      v_current_date := v_current_date + (p_interval || ' days')::INTERVAL;
    END LOOP;

  ELSIF p_freq = 'weekly' THEN
    v_eff_days := COALESCE(
      CASE WHEN cardinality(p_days_of_week) > 0 THEN p_days_of_week END,
      ARRAY[EXTRACT(DOW FROM v_start_date)::int]
    );
    v_week_start := v_start_date - EXTRACT(DOW FROM v_start_date)::int;
    WHILE v_week_start <= v_horizon LOOP
      FOREACH v_dow IN ARRAY v_eff_days LOOP
        v_current_date := v_week_start + v_dow;
        IF v_current_date >= v_start_date AND v_current_date <= v_horizon THEN
          PERFORM insert_series_event_instance(
            v_series_id, v_family_id, p_actor_user_id, p_calendar_id,
            p_title, p_description, p_is_all_day,
            v_start_time, v_end_time, v_current_date, p_reminder_minutes, p_label_color
          );
          v_count := v_count + 1;
        END IF;
      END LOOP;
      v_week_start := v_week_start + (p_interval * 7 || ' days')::INTERVAL;
    END LOOP;

  ELSIF p_freq = 'monthly' THEN
    v_dom := COALESCE(p_day_of_month, EXTRACT(DAY FROM v_start_date)::int);
    v_current_date := v_start_date;
    WHILE DATE_TRUNC('month', v_current_date)::date <= DATE_TRUNC('month', v_horizon)::date LOOP
      v_occ := LEAST(
        (DATE_TRUNC('month', v_current_date) + (v_dom - 1) * INTERVAL '1 day')::date,
        (DATE_TRUNC('month', v_current_date) + INTERVAL '1 month' - INTERVAL '1 day')::date
      );
      IF v_occ >= v_start_date AND v_occ <= v_horizon
      THEN
        PERFORM insert_series_event_instance(
          v_series_id, v_family_id, p_actor_user_id, p_calendar_id,
          p_title, p_description, p_is_all_day,
          v_start_time, v_end_time, v_occ, p_reminder_minutes, p_label_color
        );
        v_count := v_count + 1;
      END IF;
      v_current_date := (DATE_TRUNC('month', v_current_date) + (p_interval || ' months')::INTERVAL)::date;
    END LOOP;

  ELSIF p_freq = 'yearly' THEN
    v_step := 0;
    v_current_date := v_start_date;
    WHILE v_current_date <= v_horizon LOOP
      PERFORM insert_series_event_instance(
        v_series_id, v_family_id, p_actor_user_id, p_calendar_id,
        p_title, p_description, p_is_all_day,
        v_start_time, v_end_time, v_current_date, p_reminder_minutes, p_label_color
      );
      v_count := v_count + 1;
      v_step := v_step + 1;
      v_current_date := (v_start_date + (v_step * p_interval || ' years')::INTERVAL)::date;
    END LOOP;
  END IF;

  RETURN QUERY SELECT v_series_id, v_count;
END;
$$;


CREATE OR REPLACE FUNCTION convert_event_to_recurring_series_authorized(
  p_actor_user_id    uuid,
  p_event_id         uuid,
  p_calendar_id      uuid,
  p_title            text,
  p_description      text,
  p_start_at         timestamptz,
  p_end_at           timestamptz,
  p_local_start_date date,
  p_local_end_date   date,
  p_is_all_day       boolean,
  p_reminder_minutes integer[],
  p_freq             text,
  p_interval         integer,
  p_days_of_week     integer[],
  p_day_of_month     integer,
  p_end_date         date,
  p_label_color      text,
  p_today            date,
  p_use_reminder_offsets boolean DEFAULT false
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_event          events%rowtype;
  v_has_access     boolean;
  v_rule_id        uuid;
  v_series_id      uuid;
  v_horizon        date;
  v_start_time     time;
  v_offsets        integer[];
  v_series_offsets integer[];
  v_end_time       time;
  v_days_of_week   integer[];
  v_day_of_month   integer;
  v_current_date   date;
  v_week_start     date;
  v_occurrence     date;
  v_day            integer;
  v_count          integer := 0;
  v_step           integer;
BEGIN
  IF p_actor_user_id IS NULL OR p_today IS NULL THEN
    RAISE EXCEPTION 'invalid_request';
  END IF;

  SELECT * INTO v_event
  FROM events
  WHERE id = p_event_id
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
  IF v_event.series_id IS NOT NULL THEN RAISE EXCEPTION 'already_recurring'; END IF;

  IF v_event.calendar_id IS NOT NULL THEN
    SELECT (
      EXISTS(
        SELECT 1 FROM calendars
        WHERE id = v_event.calendar_id AND family_id = v_event.family_id
      )
      AND EXISTS(
        SELECT 1 FROM calendar_members
        WHERE calendar_id = v_event.calendar_id AND user_id = p_actor_user_id
      )
    ) INTO v_has_access;
  ELSE
    SELECT EXISTS(
      SELECT 1 FROM family_members
      WHERE family_id = v_event.family_id AND user_id = p_actor_user_id
    ) INTO v_has_access;
  END IF;

  IF NOT v_has_access THEN RAISE EXCEPTION 'forbidden'; END IF;

  IF p_calendar_id IS NOT NULL THEN
    SELECT (
      EXISTS(
        SELECT 1 FROM calendars
        WHERE id = p_calendar_id AND family_id = v_event.family_id
      )
      AND EXISTS(
        SELECT 1 FROM calendar_members
        WHERE calendar_id = p_calendar_id AND user_id = p_actor_user_id
      )
    ) INTO v_has_access;

    IF NOT v_has_access THEN RAISE EXCEPTION 'forbidden'; END IF;
  END IF;

  IF p_title IS NULL OR btrim(p_title) = '' OR p_start_at IS NULL OR p_end_at IS NULL
     OR p_local_start_date IS NULL OR p_local_end_date IS NULL
     OR p_is_all_day IS NULL OR p_reminder_minutes IS NULL
  THEN
    RAISE EXCEPTION 'invalid_request';
  END IF;

  IF p_local_start_date < p_today THEN RAISE EXCEPTION 'past_event'; END IF;
  IF p_local_start_date <> p_local_end_date THEN RAISE EXCEPTION 'multi_day_event'; END IF;
  IF p_end_at < p_start_at THEN RAISE EXCEPTION 'invalid_event_range'; END IF;
  IF (p_start_at AT TIME ZONE 'Asia/Tokyo')::date <> p_local_start_date
     OR (p_end_at AT TIME ZONE 'Asia/Tokyo')::date <> p_local_end_date
  THEN
    RAISE EXCEPTION 'invalid_local_date';
  END IF;

  IF p_freq NOT IN ('daily', 'weekly', 'monthly', 'yearly') THEN
    RAISE EXCEPTION 'invalid_frequency';
  END IF;
  IF p_interval IS NULL OR p_interval < 1 THEN RAISE EXCEPTION 'invalid_interval'; END IF;

  IF p_freq = 'weekly' THEN
    v_days_of_week := CASE
      WHEN cardinality(p_days_of_week) > 0 THEN p_days_of_week
      ELSE ARRAY[EXTRACT(DOW FROM p_local_start_date)::integer]
    END;

    IF EXISTS (
      SELECT 1 FROM unnest(v_days_of_week) AS selected_day
      WHERE selected_day < 0 OR selected_day > 6
    ) OR cardinality(v_days_of_week) <> (
      SELECT count(DISTINCT selected_day)::integer FROM unnest(v_days_of_week) AS selected_day
    ) THEN
      RAISE EXCEPTION 'invalid_days_of_week';
    END IF;

    IF NOT (EXTRACT(DOW FROM p_local_start_date)::integer = ANY(v_days_of_week)) THEN
      RAISE EXCEPTION 'start_day_not_selected';
    END IF;
  ELSE
    v_days_of_week := NULL;
  END IF;

  IF p_freq = 'monthly' THEN
    v_day_of_month := COALESCE(p_day_of_month, EXTRACT(DAY FROM p_local_start_date)::integer);
    IF v_day_of_month < 1 OR v_day_of_month > 31 THEN
      RAISE EXCEPTION 'invalid_day_of_month';
    END IF;
  ELSE
    v_day_of_month := NULL;
  END IF;

  IF p_end_date IS NOT NULL AND (
    p_end_date < p_local_start_date
    OR p_end_date > (p_local_start_date + (CASE WHEN p_freq = 'yearly' THEN INTERVAL '20 years' ELSE INTERVAL '2 years' END))::date
  ) THEN
    RAISE EXCEPTION 'invalid_end_date';
  END IF;

  v_offsets := resolve_event_reminder_offsets(
    p_event_id, p_reminder_minutes, v_event.is_all_day, p_is_all_day, p_use_reminder_offsets
  );
  v_series_offsets := ARRAY(
    SELECT offset_value FROM unnest(v_offsets) AS offsets(offset_value)
    WHERE is_event_reminder_choice(offset_value, p_is_all_day)
  );

  v_horizon := LEAST(
    COALESCE(p_end_date, (p_local_start_date + (CASE WHEN p_freq = 'yearly' THEN INTERVAL '20 years' ELSE INTERVAL '1 year' END))::date),
    (p_local_start_date + (CASE WHEN p_freq = 'yearly' THEN INTERVAL '20 years' ELSE INTERVAL '2 years' END))::date
  );

  IF NOT p_is_all_day THEN
    v_start_time := (p_start_at AT TIME ZONE 'UTC')::time;
    v_end_time := (p_end_at AT TIME ZONE 'UTC')::time;
  END IF;

  INSERT INTO recurrence_rules (freq, interval, days_of_week, day_of_month, end_date)
  VALUES (p_freq, p_interval, v_days_of_week, v_day_of_month, p_end_date)
  RETURNING id INTO v_rule_id;

  INSERT INTO recurrence_series (
    family_id, calendar_id, title, description, is_all_day,
    start_time, end_time, reminder_minutes, rule_id, created_by
  ) VALUES (
    v_event.family_id, p_calendar_id, p_title, p_description, p_is_all_day,
    v_start_time, v_end_time, v_series_offsets, v_rule_id, v_event.created_by
  )
  RETURNING id INTO v_series_id;

  UPDATE events SET
    calendar_id = p_calendar_id,
    title = p_title,
    description = p_description,
    start_at = p_start_at,
    end_at = p_end_at,
    is_all_day = p_is_all_day,
    label_color = p_label_color,
    series_id = v_series_id,
    series_occurrence_date = p_local_start_date,
    is_cancelled = false,
    updated_at = now()
  WHERE id = p_event_id;

  PERFORM replace_event_reminder_offsets(p_event_id, v_offsets);

  IF p_freq = 'daily' THEN
    v_current_date := p_local_start_date;
    WHILE v_current_date <= v_horizon LOOP
      PERFORM insert_series_event_instance(
        v_series_id, v_event.family_id, v_event.created_by, p_calendar_id,
        p_title, p_description, p_is_all_day,
        v_start_time, v_end_time, v_current_date, v_series_offsets, p_label_color
      );
      v_count := v_count + 1;
      v_current_date := v_current_date + (p_interval || ' days')::interval;
    END LOOP;
  ELSIF p_freq = 'weekly' THEN
    v_week_start := p_local_start_date - EXTRACT(DOW FROM p_local_start_date)::integer;
    WHILE v_week_start <= v_horizon LOOP
      FOREACH v_day IN ARRAY v_days_of_week LOOP
        v_current_date := v_week_start + v_day;
        IF v_current_date >= p_local_start_date AND v_current_date <= v_horizon THEN
          PERFORM insert_series_event_instance(
            v_series_id, v_event.family_id, v_event.created_by, p_calendar_id,
            p_title, p_description, p_is_all_day,
            v_start_time, v_end_time, v_current_date, v_series_offsets, p_label_color
          );
          v_count := v_count + 1;
        END IF;
      END LOOP;
      v_week_start := v_week_start + (p_interval * 7 || ' days')::interval;
    END LOOP;
  ELSIF p_freq = 'monthly' THEN
    v_current_date := p_local_start_date;
    WHILE date_trunc('month', v_current_date)::date <= date_trunc('month', v_horizon)::date LOOP
      v_occurrence := LEAST(
        (date_trunc('month', v_current_date) + (v_day_of_month - 1) * interval '1 day')::date,
        (date_trunc('month', v_current_date) + interval '1 month' - interval '1 day')::date
      );
      IF v_occurrence >= p_local_start_date
         AND v_occurrence <= v_horizon
      THEN
        PERFORM insert_series_event_instance(
          v_series_id, v_event.family_id, v_event.created_by, p_calendar_id,
          p_title, p_description, p_is_all_day,
          v_start_time, v_end_time, v_occurrence, v_series_offsets, p_label_color
        );
        v_count := v_count + 1;
      END IF;
      v_current_date := (
        date_trunc('month', v_current_date) + (p_interval || ' months')::interval
      )::date;
    END LOOP;
  ELSE
    v_step := 0;
    v_current_date := p_local_start_date;
    WHILE v_current_date <= v_horizon LOOP
      PERFORM insert_series_event_instance(
        v_series_id, v_event.family_id, v_event.created_by, p_calendar_id,
        p_title, p_description, p_is_all_day,
        v_start_time, v_end_time, v_current_date, v_series_offsets, p_label_color
      );
      v_count := v_count + 1;
      v_step := v_step + 1;
      v_current_date := (p_local_start_date + (v_step * p_interval || ' years')::interval)::date;
    END LOOP;
  END IF;

  RETURN json_build_object(
    'is_changed', true,
    'family_id', v_event.family_id,
    'new_calendar_id', p_calendar_id,
    'new_title', p_title,
    'new_start_at', p_start_at,
    'series_id', v_series_id,
    'event_count', v_count
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.convert_event_to_recurring_series_authorized(uuid, uuid, uuid, text, text, timestamptz, timestamptz, date, date, boolean, integer[], text, integer, integer[], integer, date, text, date, boolean) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.convert_event_to_recurring_series_authorized(uuid, uuid, uuid, text, text, timestamptz, timestamptz, date, date, boolean, integer[], text, integer, integer[], integer, date, text, date, boolean) TO service_role;

CREATE OR REPLACE FUNCTION split_recurring_series_following_authorized(
  p_actor_user_id          uuid,
  p_event_id               uuid,
  p_anchor_occurrence_date date,
  p_local_start_date        date,
  p_title                  text,
  p_description            text,
  p_has_description        boolean,
  p_start_at               timestamptz,
  p_end_at                 timestamptz,
  p_has_end_at             boolean,
  p_is_all_day             boolean,
  p_calendar_id            uuid,
  p_has_calendar_id        boolean,
  p_reminder_minutes       int[],
  p_label_color            text DEFAULT NULL,
  p_has_label_color        boolean DEFAULT false,
  p_freq                   text DEFAULT NULL,
  p_interval               int DEFAULT NULL,
  p_days_of_week           int[] DEFAULT NULL,
  p_day_of_month           int DEFAULT NULL,
  p_end_date               date DEFAULT NULL,
  p_should_update_end_date boolean DEFAULT false,
  p_use_reminder_offsets boolean DEFAULT false
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_event            events%rowtype;
  v_series           recurrence_series%rowtype;
  v_rule             recurrence_rules%rowtype;
  v_has_access       boolean;
  v_new_rule_id      uuid;
  v_new_series_id    uuid;
  v_family_id        uuid;
  v_calendar_id      uuid;
  v_title            text;
  v_description      text;
  v_is_all_day       boolean;
  v_start_date       date;
  v_horizon          date;
  v_start_time       time;
  v_end_time         time;
  v_reminder_minutes int[];
  v_requested_offsets int[];
  v_previous_offsets int[];
  v_offsets int[];
  v_target record;
  v_label_color      text;
  v_freq             text;
  v_interval         int;
  v_days_of_week     int[];
  v_day_of_month     int;
  v_end_date         date;
  v_current_date     date;
  v_eff_days         int[];
  v_dow              int;
  v_week_start       date;
  v_dom              int;
  v_occ              date;
  v_count            int := 0;
  v_step             int;
BEGIN
  SELECT * INTO v_event FROM events WHERE id = p_event_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
  IF v_event.series_id IS NULL THEN RAISE EXCEPTION 'not_series_event'; END IF;

  IF p_anchor_occurrence_date IS NULL THEN RAISE EXCEPTION 'anchor_required'; END IF;
  IF p_local_start_date IS NULL THEN RAISE EXCEPTION 'local_start_date_required'; END IF;
  IF p_start_at IS NULL THEN RAISE EXCEPTION 'start_at_required'; END IF;

  SELECT * INTO v_series FROM recurrence_series WHERE id = v_event.series_id;
  IF NOT FOUND OR v_series.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'not_found'; END IF;

  SELECT * INTO v_rule FROM recurrence_rules WHERE id = v_series.rule_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;

  IF v_event.calendar_id IS NOT NULL THEN
    SELECT (
      EXISTS(SELECT 1 FROM calendars WHERE id = v_event.calendar_id AND family_id = v_event.family_id)
      AND EXISTS(SELECT 1 FROM calendar_members WHERE calendar_id = v_event.calendar_id AND user_id = p_actor_user_id)
    ) INTO v_has_access;
  ELSE
    SELECT EXISTS(
      SELECT 1 FROM family_members WHERE family_id = v_event.family_id AND user_id = p_actor_user_id
    ) INTO v_has_access;
  END IF;
  IF NOT v_has_access THEN RAISE EXCEPTION 'forbidden'; END IF;

  v_calendar_id := CASE WHEN p_has_calendar_id THEN p_calendar_id ELSE v_event.calendar_id END;

  IF p_has_calendar_id AND p_calendar_id IS NOT NULL AND p_calendar_id IS DISTINCT FROM v_event.calendar_id THEN
    SELECT (
      EXISTS(SELECT 1 FROM calendars WHERE id = p_calendar_id AND family_id = v_event.family_id)
      AND EXISTS(SELECT 1 FROM calendar_members WHERE calendar_id = p_calendar_id AND user_id = p_actor_user_id)
    ) INTO v_has_access;
    IF NOT v_has_access THEN RAISE EXCEPTION 'forbidden'; END IF;
  END IF;

  v_start_date := p_local_start_date;
  IF v_start_date < p_anchor_occurrence_date THEN
    RAISE EXCEPTION 'invalid_start_date';
  END IF;

  PERFORM e.id FROM events e
  WHERE e.series_id = v_event.series_id AND NOT e.is_cancelled
    AND e.series_occurrence_date >= p_anchor_occurrence_date
  ORDER BY e.id
  FOR UPDATE OF e;

  v_family_id := v_event.family_id;
  v_title := COALESCE(p_title, v_event.title);
  v_description := CASE WHEN p_has_description THEN p_description ELSE v_event.description END;
  v_is_all_day := COALESCE(p_is_all_day, v_event.is_all_day);
  v_requested_offsets := resolve_event_reminder_offsets(
    p_event_id, p_reminder_minutes, v_event.is_all_day, v_is_all_day, p_use_reminder_offsets
  );
  v_reminder_minutes := ARRAY(
    SELECT DISTINCT offset_value
    FROM unnest(COALESCE(v_requested_offsets, v_series.reminder_minutes)) AS offsets(offset_value)
    WHERE is_event_reminder_choice(offset_value, v_is_all_day)
    UNION
    SELECT offset_value FROM unnest(v_series.reminder_minutes) AS previous(offset_value)
    WHERE NOT p_use_reminder_offsets AND offset_value < 0
  );
  v_label_color := CASE WHEN p_has_label_color THEN p_label_color ELSE v_event.label_color END;

  IF NOT v_is_all_day THEN
    v_start_time := (p_start_at AT TIME ZONE 'UTC')::time;
    v_end_time := COALESCE(
      CASE WHEN p_has_end_at THEN p_end_at ELSE v_event.end_at END,
      p_start_at
    ) AT TIME ZONE 'UTC';
  END IF;

  v_freq := COALESCE(p_freq, v_rule.freq);
  v_interval := COALESCE(p_interval, v_rule.interval);
  IF v_freq NOT IN ('daily', 'weekly', 'monthly', 'yearly') THEN RAISE EXCEPTION 'invalid_frequency'; END IF;
  IF v_interval < 1 THEN RAISE EXCEPTION 'invalid_interval'; END IF;

  v_days_of_week := CASE
    WHEN v_freq = 'weekly' THEN COALESCE(
      CASE WHEN p_days_of_week IS NOT NULL AND cardinality(p_days_of_week) > 0 THEN p_days_of_week END,
      ARRAY[EXTRACT(DOW FROM v_start_date)::int]
    )
    ELSE COALESCE(p_days_of_week, v_rule.days_of_week)
  END;

  v_day_of_month := CASE
    WHEN v_freq = 'monthly' THEN COALESCE(p_day_of_month, EXTRACT(DAY FROM v_start_date)::int)
    ELSE COALESCE(p_day_of_month, v_rule.day_of_month)
  END;

  v_end_date := CASE
    WHEN p_should_update_end_date THEN p_end_date
    ELSE v_rule.end_date
  END;
  IF v_end_date IS NOT NULL AND v_end_date < v_start_date THEN
    RAISE EXCEPTION 'no_future_occurrences';
  END IF;

  v_horizon := LEAST(
    COALESCE(v_end_date, (v_start_date + (CASE WHEN v_freq = 'yearly' THEN INTERVAL '20 years' ELSE INTERVAL '1 year' END))::date),
    (v_start_date + (CASE WHEN v_freq = 'yearly' THEN INTERVAL '20 years' ELSE INTERVAL '2 years' END))::date
  );

  INSERT INTO recurrence_rules (freq, interval, days_of_week, day_of_month, end_date)
  VALUES (v_freq, v_interval, v_days_of_week, v_day_of_month, v_end_date)
  RETURNING id INTO v_new_rule_id;

  INSERT INTO recurrence_series (
    family_id, calendar_id, title, description, is_all_day,
    start_time, end_time, reminder_minutes, rule_id, created_by
  ) VALUES (
    v_family_id, v_calendar_id, v_title, v_description, v_is_all_day,
    v_start_time, v_end_time, v_reminder_minutes, v_new_rule_id, p_actor_user_id
  )
  RETURNING id INTO v_new_series_id;

  IF v_freq = 'daily' THEN
    v_current_date := v_start_date;
    WHILE v_current_date <= v_horizon LOOP
      PERFORM insert_series_event_instance(
        v_new_series_id, v_family_id, p_actor_user_id, v_calendar_id,
        v_title, v_description, v_is_all_day,
        v_start_time, v_end_time, v_current_date, v_reminder_minutes, v_label_color
      );
      v_count := v_count + 1;
      v_current_date := v_current_date + (v_interval || ' days')::INTERVAL;
    END LOOP;

  ELSIF v_freq = 'weekly' THEN
    v_eff_days := v_days_of_week;
    v_week_start := v_start_date - EXTRACT(DOW FROM v_start_date)::int;
    WHILE v_week_start <= v_horizon LOOP
      FOREACH v_dow IN ARRAY v_eff_days LOOP
        v_current_date := v_week_start + v_dow;
        IF v_current_date >= v_start_date AND v_current_date <= v_horizon THEN
          PERFORM insert_series_event_instance(
            v_new_series_id, v_family_id, p_actor_user_id, v_calendar_id,
            v_title, v_description, v_is_all_day,
            v_start_time, v_end_time, v_current_date, v_reminder_minutes, v_label_color
          );
          v_count := v_count + 1;
        END IF;
      END LOOP;
      v_week_start := v_week_start + (v_interval * 7 || ' days')::INTERVAL;
    END LOOP;

  ELSIF v_freq = 'monthly' THEN
    v_dom := COALESCE(v_day_of_month, EXTRACT(DAY FROM v_start_date)::int);
    v_current_date := v_start_date;
    WHILE DATE_TRUNC('month', v_current_date)::date <= DATE_TRUNC('month', v_horizon)::date LOOP
      v_occ := LEAST(
        (DATE_TRUNC('month', v_current_date) + (v_dom - 1) * INTERVAL '1 day')::date,
        (DATE_TRUNC('month', v_current_date) + INTERVAL '1 month' - INTERVAL '1 day')::date
      );
      IF v_occ >= v_start_date AND v_occ <= v_horizon
      THEN
        PERFORM insert_series_event_instance(
          v_new_series_id, v_family_id, p_actor_user_id, v_calendar_id,
          v_title, v_description, v_is_all_day,
          v_start_time, v_end_time, v_occ, v_reminder_minutes, v_label_color
        );
        v_count := v_count + 1;
      END IF;
      v_current_date := (DATE_TRUNC('month', v_current_date) + (v_interval || ' months')::INTERVAL)::date;
    END LOOP;

  ELSIF v_freq = 'yearly' THEN
    v_step := 0;
    v_current_date := v_start_date;
    WHILE v_current_date <= v_horizon LOOP
      PERFORM insert_series_event_instance(
        v_new_series_id, v_family_id, p_actor_user_id, v_calendar_id,
        v_title, v_description, v_is_all_day,
        v_start_time, v_end_time, v_current_date, v_reminder_minutes, v_label_color
      );
      v_count := v_count + 1;
      v_step := v_step + 1;
      v_current_date := (v_start_date + (v_step * v_interval || ' years')::INTERVAL)::date;
    END LOOP;
  ELSE
    RAISE EXCEPTION 'invalid_frequency';
  END IF;

  IF v_count = 0 THEN
    RAISE EXCEPTION 'no_future_occurrences';
  END IF;

  -- Keep the alarm settings and delivery state of occurrences regenerated on the same date.
  FOR v_target IN
    SELECT replacement.id AS new_id, original.id AS previous_id, original.is_all_day AS previous_all_day
    FROM events replacement
    JOIN LATERAL (
      SELECT e.id, e.is_all_day FROM events e
      WHERE e.series_id = v_event.series_id AND NOT e.is_cancelled
        AND e.series_occurrence_date >= p_anchor_occurrence_date
        AND e.series_occurrence_date BETWEEN replacement.series_occurrence_date - 1 AND replacement.series_occurrence_date
        AND (e.start_at AT TIME ZONE 'Asia/Tokyo')::date = replacement.series_occurrence_date
      ORDER BY (e.start_at = replacement.start_at) DESC, e.series_occurrence_date
      LIMIT 1
    ) original ON true
    WHERE replacement.series_id = v_new_series_id
  LOOP
    v_previous_offsets := ARRAY(
      SELECT remind_minutes_before FROM event_reminders WHERE event_id = v_target.previous_id
    );
    v_offsets := resolve_event_reminder_offsets(
      v_target.previous_id,
      COALESCE(
        CASE WHEN p_use_reminder_offsets THEN v_requested_offsets ELSE p_reminder_minutes END,
        v_previous_offsets
      ),
      v_target.previous_all_day, v_is_all_day,
      p_use_reminder_offsets OR p_reminder_minutes IS NULL, false
    );
    DELETE FROM event_reminders WHERE event_id = v_target.new_id;
    PERFORM replace_event_reminder_offsets(v_target.new_id, v_offsets, v_target.previous_id);
  END LOOP;

  UPDATE events SET is_cancelled = true
  WHERE series_id = v_event.series_id
    AND NOT is_cancelled
    AND series_occurrence_date >= p_anchor_occurrence_date;

  DELETE FROM event_reminders er
  USING events ev
  WHERE er.event_id = ev.id
    AND ev.series_id = v_event.series_id
    AND ev.series_occurrence_date >= p_anchor_occurrence_date;

  UPDATE recurrence_rules
  SET end_date = p_anchor_occurrence_date - 1
  WHERE id = v_series.rule_id
    AND (end_date IS NULL OR end_date > p_anchor_occurrence_date - 1);

  RETURN json_build_object(
    'is_changed',      true,
    'family_id',       v_family_id,
    'series_id',       v_new_series_id,
    'old_series_id',   v_event.series_id,
    'scope',           'following',
    'event_count',     v_count,
    'new_calendar_id', v_calendar_id,
    'new_title',       v_title,
    'new_start_at',    p_start_at
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.split_recurring_series_following_authorized(uuid, uuid, date, date, text, text, boolean, timestamptz, timestamptz, boolean, boolean, uuid, boolean, int[], text, boolean, text, int, int[], int, date, boolean, boolean) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.split_recurring_series_following_authorized(uuid, uuid, date, date, text, text, boolean, timestamptz, timestamptz, boolean, boolean, uuid, boolean, int[], text, boolean, text, int, int[], int, date, boolean, boolean) TO service_role;
