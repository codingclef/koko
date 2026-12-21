-- KoKo #258 prospective production-only FK protection (unapplied).
-- Operator must first confirm exact project, preflight, permissions, and unique migration-ledger version.
-- Execute under one supported migration transaction with its ledger; no internal BEGIN/COMMIT.
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = pg_catalog, public;

DO $koko_258$
DECLARE
  expected record;
  expect_phase integer;
  expected_delete "char";
  fk_count bigint;
BEGIN
  IF current_setting('server_version_num')::int NOT BETWEEN 170000 AND 179999
    OR current_setting('lock_timeout') <> '2s'
    OR current_setting('statement_timeout') <> '30s'
  THEN
    RAISE EXCEPTION 'KoKo #258: unexpected PostgreSQL version or migration transaction bounds';
  END IF;

  LOCK TABLE public.calendars, public.events, public.recurrence_series IN ACCESS EXCLUSIVE MODE;

  IF (
    SELECT count(*)
    FROM pg_catalog.pg_constraint AS pk
    JOIN pg_catalog.pg_attribute AS a ON a.attrelid = pk.conrelid AND a.attname = 'id' AND NOT a.attisdropped
    JOIN pg_catalog.pg_class AS t ON t.oid = pk.conrelid AND t.relkind = 'r'
    WHERE pk.conrelid = 'public.calendars'::regclass AND pk.contype = 'p'
      AND pk.conkey = ARRAY[a.attnum] AND pk.convalidated AND a.atttypid = 'uuid'::regtype
  ) <> 1 THEN
    RAISE EXCEPTION 'KoKo #258: unexpected calendars primary key';
  END IF;

  FOR expect_phase IN 0..1 LOOP
    IF (
      SELECT count(*) FROM pg_catalog.pg_constraint
      WHERE confrelid = 'public.calendars'::regclass AND contype = 'f'
    ) <> 4 THEN
      RAISE EXCEPTION 'KoKo #258: unexpected inbound calendar FK count';
    END IF;

    FOR expected IN
      SELECT * FROM (VALUES
        ('events', 'events_calendar_id_fkey', 'n'::"char", 'a'::"char", true),
        ('recurrence_series', 'recurrence_series_calendar_id_fkey', 'n'::"char", 'a'::"char", true),
        ('calendar_members', 'calendar_members_calendar_id_fkey', 'c'::"char", 'c'::"char", false),
        ('user_calendar_preferences', 'user_calendar_preferences_calendar_id_fkey', 'c'::"char", 'c'::"char", false)
      ) AS expected_fk(table_name, constraint_name, old_delete, new_delete, calendar_nullable)
    LOOP
      expected_delete := CASE WHEN expect_phase = 0 THEN expected.old_delete ELSE expected.new_delete END;
      SELECT count(*) INTO fk_count
      FROM pg_catalog.pg_constraint AS c
      JOIN pg_catalog.pg_class AS t ON t.oid = c.conrelid AND t.relkind = 'r'
      JOIN pg_catalog.pg_attribute AS a ON a.attrelid = c.conrelid AND a.attname = 'calendar_id' AND NOT a.attisdropped
      JOIN pg_catalog.pg_attribute AS b ON b.attrelid = c.confrelid AND b.attname = 'id' AND NOT b.attisdropped
      WHERE c.conrelid = to_regclass('public.' || expected.table_name)
        AND c.confrelid = 'public.calendars'::regclass
        AND c.conname = expected.constraint_name AND c.contype = 'f'
        AND c.conkey = ARRAY[a.attnum] AND c.confkey = ARRAY[b.attnum]
        AND a.atttypid = 'uuid'::regtype AND b.atttypid = a.atttypid
        AND (NOT a.attnotnull) = expected.calendar_nullable
        AND c.confdeltype = expected_delete AND c.confupdtype = 'a' AND c.confmatchtype = 's'
        AND c.confdelsetcols IS NULL AND c.conparentid = 0
        AND c.convalidated AND NOT c.condeferrable AND NOT c.condeferred
        AND (
          expected.old_delete = expected.new_delete
          OR pg_catalog.obj_description(c.oid, 'pg_constraint') IS NULL
        );
      IF fk_count <> 1 THEN
        RAISE EXCEPTION 'KoKo #258: FK pre/post guard mismatch, phase %, constraint %',
          expect_phase, expected.constraint_name;
      END IF;
    END LOOP;

    IF expect_phase = 0 THEN
      ALTER TABLE public.events
        DROP CONSTRAINT events_calendar_id_fkey,
        ADD CONSTRAINT events_calendar_id_fkey
          FOREIGN KEY (calendar_id) REFERENCES public.calendars(id)
          MATCH SIMPLE ON UPDATE NO ACTION ON DELETE NO ACTION NOT DEFERRABLE;
      ALTER TABLE public.recurrence_series
        DROP CONSTRAINT recurrence_series_calendar_id_fkey,
        ADD CONSTRAINT recurrence_series_calendar_id_fkey
          FOREIGN KEY (calendar_id) REFERENCES public.calendars(id)
          MATCH SIMPLE ON UPDATE NO ACTION ON DELETE NO ACTION NOT DEFERRABLE;
    END IF;
  END LOOP;
END
$koko_258$;
