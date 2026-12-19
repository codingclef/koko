-- QA fixture only. Never apply this script to an operational database.
DO $guard$
DECLARE rec record; ct integer;
BEGIN
 IF current_setting('koko.qa_258_relationship_fixture',true) IS DISTINCT FROM 'public-ddl-memory-only' THEN
  RAISE EXCEPTION 'not approved synthetic schema';
 END IF;
 FOR rec IN SELECT * FROM (VALUES ('events'::text,'events_calendar_id_fkey'::text,'n'::text),('recurrence_series','recurrence_series_calendar_id_fkey','n'),('calendar_members','calendar_members_calendar_id_fkey','c'),('user_calendar_preferences','user_calendar_preferences_calendar_id_fkey','c')) AS wants(tab,nam,deltype)
 LOOP
  SELECT count(*) INTO ct FROM pg_catalog.pg_constraint c
   JOIN pg_catalog.pg_attribute a ON a.attrelid=c.conrelid AND a.attname='calendar_id' AND NOT a.attisdropped
   JOIN pg_catalog.pg_attribute b ON b.attrelid=c.confrelid AND b.attname='id' AND NOT b.attisdropped
   WHERE c.conrelid=to_regclass('public.'||rec.tab) AND c.confrelid='public.calendars'::regclass
    AND c.contype='f' AND c.conkey=ARRAY[a.attnum] AND c.confkey=ARRAY[b.attnum]
    AND c.conname=rec.nam AND c.confdeltype::text=rec.deltype
    AND c.confupdtype='a' AND c.confmatchtype='s' AND c.convalidated AND NOT c.condeferrable AND NOT c.condeferred
    AND a.atttypid='uuid'::regtype AND b.atttypid=a.atttypid;
  IF ct<>1 THEN RAISE EXCEPTION 'schema does not match exact expected ordinary catalog'; END IF;
 END LOOP;
END
$guard$;
ALTER TABLE public.events DROP CONSTRAINT events_calendar_id_fkey, ADD CONSTRAINT events_calendar_id_fkey FOREIGN KEY(calendar_id) REFERENCES public.calendars(id) ON DELETE NO ACTION NOT DEFERRABLE;
ALTER TABLE public.recurrence_series DROP CONSTRAINT recurrence_series_calendar_id_fkey, ADD CONSTRAINT recurrence_series_calendar_id_fkey FOREIGN KEY(calendar_id) REFERENCES public.calendars(id) ON DELETE NO ACTION NOT DEFERRABLE;
