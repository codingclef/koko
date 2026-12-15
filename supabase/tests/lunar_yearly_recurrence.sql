-- Dry-run verification for 20261215000000_lunar_yearly_recurrence.sql.
-- Run inside one transaction together with the migration, then roll back:
--   BEGIN;
--   \i supabase/migrations/20261215000000_lunar_yearly_recurrence.sql
--   \i supabase/tests/lunar_yearly_recurrence.sql  (without its BEGIN/ROLLBACK)
--   ROLLBACK;
-- As written (with BEGIN/ROLLBACK) it verifies the already-applied functions
-- with synthetic data and leaves no rows behind.
BEGIN;

DO $$
DECLARE
  v_actor uuid := gen_random_uuid();
  v_family uuid;
  v_series uuid;
  v_event uuid;
  v_dates date[];
BEGIN
  INSERT INTO auth.users (id, email) VALUES (v_actor, v_actor::text || '@example.invalid');
  INSERT INTO public.families (name) VALUES ('lunar-recurrence-test') RETURNING id INTO v_family;
  INSERT INTO public.family_members (family_id, user_id, display_name)
    VALUES (v_family, v_actor, 'Lunar recurrence test');

  -- Create: explicit solar dates for lunar 8/15 are materialized as given,
  -- and the stored rule carries the lunar anchor.
  SELECT series_id INTO v_series FROM public.create_lunar_recurring_series_authorized(
    v_actor, NULL, 'Chuseok', NULL, '2026-09-25 00:00+09', '2026-09-25 00:00+09', true,
    ARRAY[]::integer[], 8, 15, false, '2030-12-31',
    ARRAY['2026-09-25','2027-09-15','2028-10-03','2029-09-22','2030-09-12']::date[], NULL
  );
  SELECT array_agg(series_occurrence_date ORDER BY series_occurrence_date) INTO v_dates
    FROM public.events WHERE series_id = v_series AND NOT is_cancelled;
  IF v_dates <> ARRAY['2026-09-25','2027-09-15','2028-10-03','2029-09-22','2030-09-12']::date[] THEN
    RAISE EXCEPTION 'lunar create generated %', v_dates;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.recurrence_series s
    JOIN public.recurrence_rules r ON r.id = s.rule_id
    WHERE s.id = v_series AND r.freq = 'lunar_yearly'
      AND r.lunar_month = 8 AND r.lunar_day = 15 AND r.lunar_leap = false
  ) THEN
    RAISE EXCEPTION 'lunar rule anchor not stored';
  END IF;

  -- Split: following occurrences regenerate from the explicit dates and the
  -- old future occurrences are cancelled.
  SELECT id INTO STRICT v_event FROM public.events
    WHERE series_id = v_series AND series_occurrence_date = '2028-10-03';
  PERFORM public.split_lunar_recurring_series_following_authorized(
    v_actor, v_event, '2028-10-03', '2028-10-03', 'Chuseok renamed', NULL, false,
    '2028-10-03 00:00+09', NULL, false, true, NULL, false, NULL,
    p_lunar_month => 8, p_lunar_day => 15, p_lunar_leap => false,
    p_end_date => '2030-12-31',
    p_occurrence_dates => ARRAY['2028-10-03','2029-09-22','2030-09-12']::date[],
    p_should_update_end_date => true
  );
  SELECT array_agg(series_occurrence_date ORDER BY series_occurrence_date) INTO v_dates
    FROM public.events WHERE series_id = v_series AND NOT is_cancelled;
  IF v_dates <> ARRAY['2026-09-25','2027-09-15']::date[] THEN
    RAISE EXCEPTION 'lunar split left old series %', v_dates;
  END IF;

  -- Convert: a regular event becomes the first occurrence and the remaining
  -- explicit dates are materialized without duplicating the first date.
  INSERT INTO public.events (family_id, created_by, title, start_at, end_at, is_all_day)
  VALUES (v_family, v_actor, 'Chuseok convert', '2027-09-15 00:00+09', '2027-09-15 00:00+09', true)
  RETURNING id INTO v_event;
  PERFORM public.convert_lunar_event_to_recurring_series_authorized(
    v_actor, v_event, NULL, 'Chuseok convert', NULL,
    '2027-09-15 00:00+09', '2027-09-15 00:00+09', '2027-09-15', '2027-09-15', true,
    ARRAY[]::integer[], 8, 15, false, '2030-12-31',
    ARRAY['2027-09-15','2028-10-03','2029-09-22','2030-09-12']::date[], NULL, '2026-01-01'
  );
  SELECT series_id INTO v_series FROM public.events WHERE id = v_event;
  SELECT array_agg(series_occurrence_date ORDER BY series_occurrence_date) INTO v_dates
    FROM public.events WHERE series_id = v_series AND NOT is_cancelled;
  IF v_dates <> ARRAY['2027-09-15','2028-10-03','2029-09-22','2030-09-12']::date[] THEN
    RAISE EXCEPTION 'lunar convert generated %', v_dates;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.recurrence_series s
    JOIN public.recurrence_rules r ON r.id = s.rule_id
    WHERE s.id = v_series AND r.freq = 'lunar_yearly'
      AND r.lunar_month = 8 AND r.lunar_day = 15 AND r.lunar_leap = false
  ) THEN
    RAISE EXCEPTION 'lunar convert rule anchor not stored';
  END IF;

  -- Invalid date arrays are rejected.
  BEGIN
    PERFORM public.create_lunar_recurring_series_authorized(
      v_actor, NULL, 'Bad', NULL, '2026-09-25 00:00+09', '2026-09-25 00:00+09', true,
      ARRAY[]::integer[], 8, 15, false, NULL,
      ARRAY['2026-09-25','2026-09-25']::date[], NULL
    );
    RAISE EXCEPTION 'duplicate occurrence dates were accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'invalid_occurrence_dates' THEN RAISE; END IF;
  END;
END;
$$;

ROLLBACK;
