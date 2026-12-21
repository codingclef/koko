-- KoKo: add six event-label choices to the two validated CHECK allowlists.
-- Only these two CHECK definitions change; no rows, permissions, or history are written here.
-- PostgreSQL evaluates this entire DO as one statement. No transaction control.
-- Take both table locks NOWAIT, in the same order, before admission or DDL.
-- Cap further lock waits without relaxing any already shorter lock_timeout.
-- This does not set statement_timeout: a command cannot re-arm its own entry timer.
-- Main heap size ceilings bound the scan scope, not elapsed I/O time.
DO $koko_vivid_event_label_allowlist$
DECLARE
  original_path CONSTANT text := pg_catalog.current_setting('search_path');
  original_lock_timeout CONSTANT text := pg_catalog.current_setting('lock_timeout');
  entry_lock_ms integer;
  phase integer;
  spec record;
  admitted record;
  signature jsonb;
  relation_snapshots jsonb := '{}'::jsonb;
BEGIN
  PERFORM pg_catalog.set_config('search_path', 'pg_catalog', true);
  SELECT setting::integer INTO STRICT entry_lock_ms FROM pg_catalog.pg_settings WHERE name = 'lock_timeout';
  IF entry_lock_ms = 0 OR entry_lock_ms > 1000 THEN
    PERFORM pg_catalog.set_config('lock_timeout', '1000ms', true);
  END IF;

  LOCK TABLE ONLY public.events, ONLY public.user_calendar_preferences
    IN ACCESS EXCLUSIVE MODE NOWAIT;

  FOR phase IN 0..1 LOOP
    IF phase = 1 THEN
      ALTER TABLE ONLY public.events
        DROP CONSTRAINT events_label_color_check,
        ADD CONSTRAINT events_label_color_check CHECK (
          label_color IS NULL OR label_color = ANY (ARRAY[
            '#f97316','#3b82f6','#22c55e','#a855f7',
            '#ec4899','#14b8a6','#ef4444','#eab308',
            '#10b981','#06b6d4','#f59e0b','#6b7280',
            '#ffb786','#ffda67','#8fe7b5','#a4c7ff','#dab3ff','#ffaccf'
          ])
        );

      ALTER TABLE ONLY public.user_calendar_preferences
        DROP CONSTRAINT user_calendar_preferences_label_color_check,
        ADD CONSTRAINT user_calendar_preferences_label_color_check CHECK (
          last_label_color IS NULL OR last_label_color = ANY (ARRAY[
            '#f97316','#3b82f6','#22c55e','#a855f7',
            '#ec4899','#14b8a6','#ef4444','#eab308',
            '#10b981','#06b6d4','#f59e0b','#6b7280',
            '#ffb786','#ffda67','#8fe7b5','#a4c7ff','#dab3ff','#ffaccf'
          ])
        );
    END IF;

    FOR spec IN
      SELECT * FROM (VALUES
        ('events','label_color','events_label_color_check',4194304,
         '97be9acd6885efd5a4cbf883343e729ee505683563964c2e6fe6a46f8be051ea',
         'f47fccad993498dba029ee6676fac634aabd125a89d06b80d01bacd33fa4a389'),
        ('user_calendar_preferences','last_label_color','user_calendar_preferences_label_color_check',524288,
         'af4c18edb41cbfd7d4e0182867a35faf67acdf4f6d62085bbc4db1af50987e63',
         'cb9967520c1ed4f0455172e3fce78582714efd180692cacdf8e94e48a7bc8714')
      ) AS specs(table_name, column_name, check_name, max_heap_bytes, old_hash, new_hash)
      ORDER BY table_name
    LOOP
      SELECT t.oid AS relation_id, t.relowner AS owner_id, t.relacl AS relation_acl,
             t.relfilenode AS heap_id, t.relrowsecurity AS uses_rls, t.relforcerowsecurity AS forces_rls,
             a.attnum AS column_number, a.attcollation AS column_collation, a.attacl AS column_acl,
             pg_catalog.pg_relation_size(t.oid, 'main') AS heap_bytes,
             pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.regexp_replace(
               pg_catalog.pg_get_expr(c.conbin, c.conrelid), '[[:space:]]+', '', 'g'), 'UTF8')), 'hex') AS checksum
      INTO admitted
      FROM pg_catalog.pg_namespace n
      JOIN pg_catalog.pg_class t ON t.relnamespace = n.oid
      JOIN pg_catalog.pg_attribute a ON a.attrelid = t.oid
      JOIN pg_catalog.pg_constraint c ON c.conrelid = t.oid AND c.connamespace = n.oid
      WHERE n.nspname = 'public' AND t.relname = spec.table_name
        AND t.relkind = 'r' AND t.relpersistence = 'p' AND NOT t.relispartition
        AND pg_catalog.pg_get_userbyid(t.relowner) = current_user
        AND t.relrowsecurity AND NOT t.relforcerowsecurity
        AND NOT EXISTS (
          SELECT 1 FROM pg_catalog.pg_inherits i WHERE t.oid IN (i.inhrelid, i.inhparent)
        )
        AND a.attname = spec.column_name AND a.attnum > 0 AND NOT a.attisdropped
        AND a.atttypid = 'pg_catalog.text'::pg_catalog.regtype AND a.atttypmod = -1
        AND NOT a.attnotnull AND NOT a.atthasdef AND a.attidentity = '' AND a.attgenerated = ''
        AND c.conname = spec.check_name AND c.contype = 'c' AND c.convalidated
        AND c.conislocal AND NOT c.connoinherit AND c.coninhcount = 0 AND c.conparentid = 0
        AND NOT c.condeferrable AND NOT c.condeferred
        AND c.conkey = ARRAY[a.attnum]::smallint[];

      IF NOT FOUND OR admitted.relation_id IS NULL
        OR admitted.heap_bytes IS NULL OR admitted.heap_bytes > spec.max_heap_bytes
        OR admitted.checksum IS DISTINCT FROM (CASE WHEN phase = 0 THEN spec.old_hash ELSE spec.new_hash END)
      THEN
        RAISE EXCEPTION 'KoKo vivid-label catalog check failed on %, phase %', spec.table_name, phase;
      END IF;

      signature := pg_catalog.jsonb_build_array(
        admitted.relation_id, admitted.owner_id, admitted.relation_acl, admitted.heap_id,
        admitted.uses_rls, admitted.forces_rls,
        admitted.column_number, admitted.column_collation, admitted.column_acl
      );
      IF phase = 0 THEN
        relation_snapshots := relation_snapshots || pg_catalog.jsonb_build_object(spec.table_name, signature);
      ELSIF (relation_snapshots -> spec.table_name) IS DISTINCT FROM signature THEN
        RAISE EXCEPTION 'KoKo vivid-label relation metadata changed on %', spec.table_name;
      END IF;
    END LOOP;
  END LOOP;

  PERFORM pg_catalog.set_config('lock_timeout', original_lock_timeout, true);
  PERFORM pg_catalog.set_config('search_path', original_path, true);
END;
$koko_vivid_event_label_allowlist$;
