-- KoKo Phase 2 reminder storage cleanup: drop temporary legacy shopping_* compatibility views and RPC wrappers.
-- One top-level statement; caller must establish a bounded statement_timeout before sending the SQL.
do $koko_reminder_storage_cleanup$
declare
  v_ms bigint;
  v_oid oid;
  v_name text;
  v_sig text;
begin
  if pg_catalog.current_setting('server_version_num')::int < 170000 then
    raise exception 'Reminder storage cleanup requires PostgreSQL 17 or newer';
  end if;
  select setting::bigint into strict v_ms
  from pg_catalog.pg_settings where name = 'statement_timeout' and unit = 'ms';
  if v_ms < 1 or v_ms > 120000 then
    raise exception 'Reminder storage cleanup requires an existing statement_timeout of 1 to 120000 ms';
  end if;
  if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('koko:reminder-storage-rename', 0)) then
    raise exception 'Reminder storage cleanup is busy; no changes made';
  end if;
  select setting::bigint into strict v_ms
  from pg_catalog.pg_settings where name = 'lock_timeout' and unit = 'ms';
  if v_ms = 0 or v_ms > 2000 then
    perform pg_catalog.set_config('lock_timeout', '2s', true);
  end if;
  perform pg_catalog.set_config('search_path', 'public, pg_catalog', true);

  -- Ensure physical reminder_* tables are in place before removing legacy compatibility objects.
  if pg_catalog.to_regclass('public.reminder_lists') is null
     or pg_catalog.to_regclass('public.reminder_items') is null
     or (select relkind from pg_catalog.pg_class where oid = pg_catalog.to_regclass('public.reminder_lists')) <> 'r'
     or (select relkind from pg_catalog.pg_class where oid = pg_catalog.to_regclass('public.reminder_items')) <> 'r' then
    raise exception 'Physical reminder_lists / reminder_items tables must exist before cleanup';
  end if;

  foreach v_name in array array['shopping_items', 'shopping_lists'] loop
    v_oid := pg_catalog.to_regclass('public.' || v_name);
    if v_oid is not null then
      if (select relkind from pg_catalog.pg_class where oid = v_oid) <> 'v' then
        raise exception 'Refusing to drop non-view legacy relation: %', v_name;
      end if;
      execute format('drop view public.%I', v_name);
    end if;
  end loop;

  foreach v_sig in array array[
    'add_shopping_item_authorized(uuid,uuid,text,uuid)',
    'create_shopping_list_authorized(uuid,uuid,text,text,uuid)',
    'update_shopping_list_group_authorized(uuid,uuid,uuid)'
  ] loop
    v_oid := pg_catalog.to_regprocedure('public.' || v_sig);
    if v_oid is not null then
      if (select prosecdef from pg_catalog.pg_proc where oid = v_oid) then
        raise exception 'Refusing to drop SECURITY DEFINER function: %', v_sig;
      end if;
      execute format('drop function public.%s', v_sig);
    end if;
  end loop;

  if pg_catalog.to_regclass('public.shopping_lists') is not null
     or pg_catalog.to_regclass('public.shopping_items') is not null
     or pg_catalog.to_regprocedure('public.add_shopping_item_authorized(uuid,uuid,text,uuid)') is not null
     or pg_catalog.to_regprocedure('public.create_shopping_list_authorized(uuid,uuid,text,text,uuid)') is not null
     or pg_catalog.to_regprocedure('public.update_shopping_list_group_authorized(uuid,uuid,uuid)') is not null then
    raise exception 'Legacy compatibility cleanup postcheck failed';
  end if;

  perform pg_catalog.pg_notify('pgrst', 'reload schema');
end
$koko_reminder_storage_cleanup$;
