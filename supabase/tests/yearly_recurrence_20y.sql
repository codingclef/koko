-- Dry-run verification for 20261214000000_yearly_recurrence_20y.sql.
-- Run inside one transaction together with the migration, then roll back:
--   BEGIN;
--   \i supabase/migrations/20261214000000_yearly_recurrence_20y.sql
--   \i supabase/tests/yearly_recurrence_20y.sql  (without its BEGIN/ROLLBACK)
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
  INSERT INTO public.families (name) VALUES ('yearly-recurrence-test') RETURNING id INTO v_family;
  INSERT INTO public.family_members (family_id, user_id, display_name)
    VALUES (v_family, v_actor, 'Yearly recurrence test');

  -- Monthly day 31 clamps to month end instead of skipping short months.
  SELECT series_id INTO v_series FROM public.create_recurring_series_authorized(
    v_actor, NULL, 'Monthly 31', NULL, '2027-01-31 00:00+09', '2027-01-31 00:00+09', true,
    ARRAY[]::integer[], 'monthly', 1, ARRAY[]::integer[], 31, '2027-05-31', NULL
  );
  SELECT array_agg(series_occurrence_date ORDER BY series_occurrence_date) INTO v_dates
    FROM public.events WHERE series_id = v_series AND NOT is_cancelled;
  IF v_dates <> ARRAY['2027-01-31','2027-02-28','2027-03-31','2027-04-30','2027-05-31']::date[] THEN
    RAISE EXCEPTION 'monthly clamp generated %', v_dates;
  END IF;

  -- Yearly Feb 29 anchors on the start date: Feb 28 in non-leap years,
  -- back to Feb 29 in the next leap year, and the 20-year horizon applies.
  SELECT series_id INTO v_series FROM public.create_recurring_series_authorized(
    v_actor, NULL, 'Leap birthday', NULL, '2028-02-29 00:00+09', '2028-02-29 00:00+09', true,
    ARRAY[]::integer[], 'yearly', 1, ARRAY[]::integer[], NULL, NULL, NULL
  );
  SELECT array_agg(series_occurrence_date ORDER BY series_occurrence_date) INTO v_dates
    FROM public.events WHERE series_id = v_series AND NOT is_cancelled;
  IF v_dates[1] <> '2028-02-29' OR v_dates[2] <> '2029-02-28'
     OR v_dates[5] <> '2032-02-29' OR v_dates[cardinality(v_dates)] <> '2048-02-29'
     OR cardinality(v_dates) <> 21 THEN
    RAISE EXCEPTION 'yearly anchor/horizon generated %', v_dates;
  END IF;

  -- Split keeps generating with the new semantics (monthly clamp after split).
  SELECT series_id INTO v_series FROM public.create_recurring_series_authorized(
    v_actor, NULL, 'Monthly split', NULL, '2027-01-31 00:00+09', '2027-01-31 00:00+09', true,
    ARRAY[]::integer[], 'monthly', 1, ARRAY[]::integer[], 31, '2027-06-30', NULL
  );
  SELECT id INTO STRICT v_event FROM public.events
    WHERE series_id = v_series AND series_occurrence_date = '2027-03-31';
  PERFORM public.split_recurring_series_following_authorized(
    v_actor, v_event, '2027-03-31', '2027-03-31', 'Monthly split renamed', NULL, false,
    '2027-03-31 00:00+09', NULL, false, true, NULL, false, NULL,
    p_freq => 'monthly', p_interval => 1, p_day_of_month => 31,
    p_end_date => '2027-06-30', p_should_update_end_date => true
  );
  IF NOT EXISTS (
    SELECT 1 FROM public.events
    WHERE title = 'Monthly split renamed' AND series_occurrence_date = '2027-04-30'
      AND NOT is_cancelled
  ) THEN
    RAISE EXCEPTION 'split monthly clamp did not generate 2027-04-30';
  END IF;
END $$;

ROLLBACK;
