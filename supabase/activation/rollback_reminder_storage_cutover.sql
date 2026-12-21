-- KoKo phased reminder storage rename rollback (reverse with reminder_* compatibility views and RPC wrappers).
-- Restores physical shopping_* tables/RPCs while keeping reminder_* views (security_invoker=true)
-- and SECURITY INVOKER wrapper RPCs alive so both app versions remain operational during rollback.
-- One top-level statement; caller must establish a bounded statement_timeout before sending the SQL.
do $koko_reminder_storage_rollback$
declare
  v_ms bigint;
  v_role oid := (current_user::regrole)::oid;
  v_tbl record;
  v_fn record;
  v_rel pg_catalog.pg_class%rowtype;
  v_proc pg_catalog.pg_proc%rowtype;

  v_oids oid[] := '{}'::oid[];
  v_pending jsonb := '[]'::jsonb;
  v_original text;
  v_changed text;
  v_plan jsonb;
  v_pre_sha text;
  v_expected_post_sha text;
  v_after oid;
begin
  if pg_catalog.current_setting('server_version_num')::int < 170000 then
    raise exception 'Reminder storage rollback requires PostgreSQL 17 or newer';
  end if;
  select setting::bigint into strict v_ms
  from pg_catalog.pg_settings where name = 'statement_timeout' and unit = 'ms';
  if v_ms < 1 or v_ms > 120000 then
    raise exception 'Reminder storage rollback requires an existing statement_timeout of 1 to 120000 ms';
  end if;
  if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('koko:reminder-storage-rename', 0)) then
    raise exception 'Reminder storage rollback is busy; no changes made';
  end if;
  select setting::bigint into strict v_ms
  from pg_catalog.pg_settings where name = 'lock_timeout' and unit = 'ms';
  if v_ms = 0 or v_ms > 2000 then
    perform pg_catalog.set_config('lock_timeout', '2s', true);
  end if;
  perform pg_catalog.set_config('search_path', 'public, pg_catalog', true);

  if pg_catalog.to_regclass('public.reminder_lists') is null
     or pg_catalog.to_regclass('public.reminder_items') is null
     or (select relkind from pg_catalog.pg_class where oid = pg_catalog.to_regclass('public.reminder_lists')) <> 'r'
     or (select relkind from pg_catalog.pg_class where oid = pg_catalog.to_regclass('public.reminder_items')) <> 'r' then
    raise exception 'Physical reminder_lists / reminder_items tables are not present for rollback';
  end if;

  lock table public.reminder_lists, public.reminder_items in access exclusive mode;

  -- Remove forward compatibility views and wrapper RPCs first (only if they are views / invoker wrappers).
  for v_tbl in select * from (values ('shopping_items'), ('shopping_lists')) as v(name)
  loop
    v_after := pg_catalog.to_regclass('public.' || v_tbl.name);
    if v_after is not null then
      if (select relkind from pg_catalog.pg_class where oid = v_after) <> 'v' then
        raise exception 'Expected compatibility view, found non-view: %', v_tbl.name;
      end if;
      execute format('drop view public.%I', v_tbl.name);
    end if;
  end loop;

  for v_fn in select * from (values
      ('add_shopping_item_authorized(uuid,uuid,text,uuid)'),
      ('create_shopping_list_authorized(uuid,uuid,text,text,uuid)'),
      ('update_shopping_list_group_authorized(uuid,uuid,uuid)')
    ) as w(sig)
  loop
    v_after := pg_catalog.to_regprocedure('public.' || v_fn.sig);
    if v_after is not null then
      if (select prosecdef from pg_catalog.pg_proc where oid = v_after) then
        raise exception 'Expected invoker wrapper, found SECURITY DEFINER: %', v_fn.sig;
      end if;
      execute format('drop function public.%s', v_fn.sig);
    end if;
  end loop;

  for v_fn in select * from (values
      ('add_reminder_item_authorized', 'add_shopping_item_authorized', 'uuid,uuid,text,uuid', 'be1095bf97cb10b81939ab658c6e4bdcfe4b70ed1042d75853db4ed0804cc74d', '7709158625092da9f381295b4ea02964d492940393db892793c166d6804d6d64', null::text, null::text),
      ('create_reminder_list_authorized', 'create_shopping_list_authorized', 'uuid,uuid,text,text,uuid', '8c57b1379fe49a21e52744511ff9d5d8990260b030891d62c664717556e2288b', '8a33f2189fc40502b07360bd36c041e69e17972a2f2a50f5bb08e275078608d3', null::text, null::text),
      ('get_my_list_ids', 'get_my_list_ids', '', '8ac94b9cde54531a50c7742497919dc685f37a6df88b95ba5b86a40dbda55e7a', 'febd196df7ad783e173aa7d6d371d5a79f363b99b0a2c88c97f29e8a9c2c1ed4', null::text, null::text),
      ('update_reminder_list_group_authorized', 'update_shopping_list_group_authorized', 'uuid,uuid,uuid', '8b27f12342e7af8c36a8a36dfb1ac7475d24e8193104c7f23447ad9f77d33a8f', '24b8fcf10c1f5cb13e292a963e851ddac696b449dd97d992eb98d3bd6e8bbab8', 'e07c28843b12c03a75c09fc6378bae6d0304912dda9e7c858d861f411990e702', '955ef0cee615b9777a754e6f9a9ac26533cc2768c94fdf3b0f848c089c7f1dbc')
    ) as f(src, dst, args, pre_sha, post_sha, live_pre_sha, live_post_sha)
  loop
    select * into v_proc from pg_catalog.pg_proc
    where oid = pg_catalog.to_regprocedure('public.' || v_fn.src || '(' || v_fn.args || ')');
    if not found or v_proc.proowner <> v_role or v_proc.prokind <> 'f' or not v_proc.prosecdef then
      raise exception 'Rollback source function owner/identity differs: %', v_fn.src;
    end if;
    v_original := pg_catalog.pg_get_functiondef(v_proc.oid);
    v_pre_sha := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_original, 'UTF8')), 'hex');
    v_expected_post_sha := case v_pre_sha
      when v_fn.pre_sha then v_fn.post_sha
      when v_fn.live_pre_sha then v_fn.live_post_sha
      else null
    end;
    if v_expected_post_sha is null then
      raise exception 'Rollback source function differs from reviewed postimage: %', v_fn.src;
    end if;
    v_changed := replace(replace(v_original, 'reminder_lists', 'shopping_lists'), 'reminder_items', 'shopping_items');
    if v_fn.src <> v_fn.dst then
      v_changed := replace(v_changed, 'FUNCTION public.' || v_fn.src || '(', 'FUNCTION public.' || v_fn.dst || '(');
    end if;
    if pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_changed, 'UTF8')), 'hex') <> v_expected_post_sha then
      raise exception 'Rollback function no longer matches reviewed inverse: %', v_fn.src;
    end if;
    v_oids := array_append(v_oids, v_proc.oid);
    v_pending := v_pending || jsonb_build_array(jsonb_build_object(
      'kind', 'function', 'oid', v_proc.oid::text, 'src', v_fn.src, 'dst', v_fn.dst, 'args', v_fn.args,
      'post_sha', v_expected_post_sha, 'sql', v_changed));
  end loop;

  alter table public.reminder_lists rename to shopping_lists;
  alter table public.reminder_items rename to shopping_items;
  alter table public.shopping_items rename constraint reminder_items_checked_by_fkey to shopping_items_checked_by_fkey;
  alter table public.shopping_items rename constraint reminder_items_created_by_fkey to shopping_items_created_by_fkey;
  alter table public.shopping_items rename constraint reminder_items_list_id_fkey to shopping_items_list_id_fkey;
  alter table public.shopping_items rename constraint reminder_items_pkey to shopping_items_pkey;
  alter table public.shopping_lists rename constraint reminder_lists_created_by_fkey to shopping_lists_created_by_fkey;
  alter table public.shopping_lists rename constraint reminder_lists_family_id_fkey to shopping_lists_family_id_fkey;
  alter table public.shopping_lists rename constraint reminder_lists_pkey to shopping_lists_pkey;
  alter table public.shopping_lists rename constraint reminder_lists_reminder_group_family_fkey to shopping_lists_reminder_group_family_fkey;
  alter table public.shopping_lists rename constraint reminder_lists_type_check to shopping_lists_type_check;
  alter trigger reminder_lists_prevent_scope_change on public.shopping_lists rename to shopping_lists_prevent_scope_change;

  for v_plan in select value from jsonb_array_elements(v_pending)
                  where value->>'kind' = 'function'
  loop
    if v_plan->>'src' <> v_plan->>'dst' then
      execute format('alter function public.%I(%s) rename to %I',
                     v_plan->>'src', v_plan->>'args', v_plan->>'dst');
    end if;
    execute v_plan->>'sql';
    v_after := pg_catalog.to_regprocedure('public.' || (v_plan->>'dst') || '(' || (v_plan->>'args') || ')');
    if v_after is distinct from (v_plan->>'oid')::oid
       or pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.pg_get_functiondef(v_after), 'UTF8')), 'hex')
          <> v_plan->>'post_sha' then
      raise exception 'Rollback function postcheck failed: %', v_plan->>'dst';
    end if;
  end loop;

  -- Reverse compatibility views & RPC wrappers so already-open reminder_* clients stay working during rollback.
  execute $view$
    create view public.reminder_lists
    with (security_invoker = true) as
    select id, family_id, created_by, name, created_at, type, sort_order, reminder_group_id
    from public.shopping_lists
  $view$;
  execute $view$
    create view public.reminder_items
    with (security_invoker = true) as
    select id, list_id, created_by, name, is_checked, checked_by, checked_at, sort_order, created_at
    from public.shopping_items
  $view$;

  revoke all on public.reminder_lists from public, anon, authenticated;
  revoke all on public.reminder_items from public, anon, authenticated;
  grant select, update, delete on public.reminder_lists to authenticated;
  grant select, update, delete on public.reminder_items to authenticated;
  grant all on public.reminder_lists to service_role;
  grant all on public.reminder_items to service_role;

  execute $fn$
    create function public.create_reminder_list_authorized(
      p_actor_user_id uuid,
      p_family_id uuid,
      p_name text,
      p_type text,
      p_reminder_group_id uuid default null
    )
    returns public.shopping_lists
    language sql
    security invoker
    set search_path = public, pg_catalog
    as $body$
      select public.create_shopping_list_authorized(
        p_actor_user_id,
        p_family_id,
        p_name,
        p_type,
        p_reminder_group_id
      );
    $body$
  $fn$;

  execute $fn$
    create function public.update_reminder_list_group_authorized(
      p_actor_user_id uuid,
      p_list_id uuid,
      p_reminder_group_id uuid default null
    )
    returns public.shopping_lists
    language sql
    security invoker
    set search_path = public, pg_catalog
    as $body$
      select public.update_shopping_list_group_authorized(
        p_actor_user_id,
        p_list_id,
        p_reminder_group_id
      );
    $body$
  $fn$;

  execute $fn$
    create function public.add_reminder_item_authorized(
      p_actor_user_id uuid,
      p_list_id uuid,
      p_name text,
      p_after_item_id uuid default null
    )
    returns public.shopping_items
    language sql
    security invoker
    set search_path = public, pg_catalog
    as $body$
      select public.add_shopping_item_authorized(
        p_actor_user_id,
        p_list_id,
        p_name,
        p_after_item_id
      );
    $body$
  $fn$;

  revoke all on function public.create_reminder_list_authorized(uuid, uuid, text, text, uuid) from public, anon;
  grant execute on function public.create_reminder_list_authorized(uuid, uuid, text, text, uuid) to authenticated, service_role;
  revoke all on function public.update_reminder_list_group_authorized(uuid, uuid, uuid) from public, anon;
  grant execute on function public.update_reminder_list_group_authorized(uuid, uuid, uuid) to authenticated, service_role;
  revoke all on function public.add_reminder_item_authorized(uuid, uuid, text, uuid) from public, anon;
  grant execute on function public.add_reminder_item_authorized(uuid, uuid, text, uuid) to authenticated, service_role;

  perform pg_catalog.pg_notify('pgrst', 'reload schema');
end
$koko_reminder_storage_rollback$;
