-- KoKo phased reminder storage rename (forward with legacy compatibility views and RPC wrappers).
-- Physical tables/RPCs move to reminder_* while legacy shopping_* views (security_invoker=true)
-- and SECURITY INVOKER wrapper RPCs preserve read/write compatibility for already-open clients.
-- One top-level statement; caller must establish a bounded statement_timeout before sending the SQL.
do $koko_reminder_storage$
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
    raise exception 'Reminder storage rename requires PostgreSQL 17 or newer';
  end if;
  select setting::bigint into strict v_ms
  from pg_catalog.pg_settings where name = 'statement_timeout' and unit = 'ms';
  if v_ms < 1 or v_ms > 120000 then
    raise exception 'Reminder storage rename requires an existing statement_timeout of 1 to 120000 ms';
  end if;
  if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('koko:reminder-storage-rename', 0)) then
    raise exception 'Reminder storage rename is busy; no changes made';
  end if;
  select setting::bigint into strict v_ms
  from pg_catalog.pg_settings where name = 'lock_timeout' and unit = 'ms';
  if v_ms = 0 or v_ms > 2000 then
    perform pg_catalog.set_config('lock_timeout', '2s', true);
  end if;
  perform pg_catalog.set_config('search_path', 'public, pg_catalog', true);

  if pg_catalog.to_regclass('public.shopping_lists') is null
     or pg_catalog.to_regclass('public.shopping_items') is null
     or pg_catalog.to_regclass('public.reminder_lists') is not null
     or pg_catalog.to_regclass('public.reminder_items') is not null
     or pg_catalog.to_regtype('public.reminder_lists') is not null
     or pg_catalog.to_regtype('public.reminder_items') is not null then
    raise exception 'Reminder storage tables do not match the reviewed source/target names';
  end if;

  lock table public.shopping_lists, public.shopping_items in access exclusive mode;

  for v_tbl in select * from (values
      ('shopping_items', 'reminder_items', array['id','list_id','created_by','name','is_checked','checked_by','checked_at','sort_order','created_at']::text[]),
      ('shopping_lists', 'reminder_lists', array['id','family_id','created_by','name','created_at','type','sort_order','reminder_group_id']::text[])
    ) as t(src, dst, columns)
  loop
    select * into strict v_rel from pg_catalog.pg_class
    where oid = pg_catalog.to_regclass('public.' || v_tbl.src);
    if v_rel.relkind <> 'r' or v_rel.relowner <> v_role or not v_rel.relrowsecurity
      or v_rel.relreplident <> 'f' or
      array(select a.attname::text from pg_catalog.pg_attribute a
            where a.attrelid = v_rel.oid and a.attnum > 0 and not a.attisdropped order by a.attnum) <> v_tbl.columns
      or not exists (select from pg_catalog.pg_publication_rel pr
          join pg_catalog.pg_publication pu on pu.oid = pr.prpubid
          where pr.prrelid = v_rel.oid and pu.pubname = 'supabase_realtime') then
      raise exception 'Reminder storage table metadata differs: %', v_tbl.src;
    end if;
    v_pending := v_pending || jsonb_build_array(jsonb_build_object(
      'kind', 'relation', 'oid', v_rel.oid::text, 'dst', v_tbl.dst,
      'before', to_jsonb(v_rel) - 'relname'));
  end loop;

  -- Fail closed before the first rename if any text body is outside the reviewed set.
  for v_fn in select * from (values
      ('add_shopping_item_authorized', 'add_reminder_item_authorized', 'uuid,uuid,text,uuid', '7709158625092da9f381295b4ea02964d492940393db892793c166d6804d6d64', 'be1095bf97cb10b81939ab658c6e4bdcfe4b70ed1042d75853db4ed0804cc74d', null::text, null::text),
      ('create_shopping_list_authorized', 'create_reminder_list_authorized', 'uuid,uuid,text,text,uuid', '8a33f2189fc40502b07360bd36c041e69e17972a2f2a50f5bb08e275078608d3', '8c57b1379fe49a21e52744511ff9d5d8990260b030891d62c664717556e2288b', null::text, null::text),
      ('get_my_list_ids', 'get_my_list_ids', '', 'febd196df7ad783e173aa7d6d371d5a79f363b99b0a2c88c97f29e8a9c2c1ed4', '8ac94b9cde54531a50c7742497919dc685f37a6df88b95ba5b86a40dbda55e7a', null::text, null::text),
      ('update_shopping_list_group_authorized', 'update_reminder_list_group_authorized', 'uuid,uuid,uuid', '24b8fcf10c1f5cb13e292a963e851ddac696b449dd97d992eb98d3bd6e8bbab8', '8b27f12342e7af8c36a8a36dfb1ac7475d24e8193104c7f23447ad9f77d33a8f', '955ef0cee615b9777a754e6f9a9ac26533cc2768c94fdf3b0f848c089c7f1dbc', 'e07c28843b12c03a75c09fc6378bae6d0304912dda9e7c858d861f411990e702')
    ) as f(src, dst, args, pre_sha, post_sha, live_pre_sha, live_post_sha)
  loop
    select * into v_proc from pg_catalog.pg_proc
    where oid = pg_catalog.to_regprocedure('public.' || v_fn.src || '(' || v_fn.args || ')');
    if not found or v_proc.proowner <> v_role or v_proc.prokind <> 'f' or not v_proc.prosecdef then
      raise exception 'Reminder storage function owner/identity differs: %', v_fn.src;
    end if;
    if v_fn.src <> v_fn.dst and pg_catalog.to_regprocedure('public.' || v_fn.dst || '(' || v_fn.args || ')') is not null then
      raise exception 'Reminder storage destination RPC already exists: %', v_fn.dst;
    end if;
    v_original := pg_catalog.pg_get_functiondef(v_proc.oid);
    v_pre_sha := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_original, 'UTF8')), 'hex');
    -- Select one exact reviewed preimage and its paired exact postimage.
    v_expected_post_sha := case v_pre_sha
      when v_fn.pre_sha then v_fn.post_sha
      when v_fn.live_pre_sha then v_fn.live_post_sha
      else null
    end;
    if v_expected_post_sha is null then
      raise exception 'Reminder storage function differs from reviewed preimage: %', v_fn.src;
    end if;
    v_changed := replace(replace(v_original, 'shopping_lists', 'reminder_lists'), 'shopping_items', 'reminder_items');
    if v_fn.src <> v_fn.dst then
      v_changed := replace(v_changed, 'FUNCTION public.' || v_fn.src || '(', 'FUNCTION public.' || v_fn.dst || '(');
    end if;
    if pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_changed, 'UTF8')), 'hex') <> v_expected_post_sha then
      raise exception 'Reminder storage function no longer matches reviewed rename: %', v_fn.src;
    end if;
    v_oids := array_append(v_oids, v_proc.oid);
    v_pending := v_pending || jsonb_build_array(jsonb_build_object(
      'kind', 'function', 'oid', v_proc.oid::text, 'src', v_fn.src, 'dst', v_fn.dst, 'args', v_fn.args,
      'post_sha', v_expected_post_sha, 'sql', v_changed, 'before', to_jsonb(v_proc) - 'proname' - 'prosrc'));
  end loop;
  if cardinality(v_oids) <> 4 or exists (
    select from pg_catalog.pg_proc p where p.pronamespace = 'public'::regnamespace
      and (p.proname::text = any(array['add_shopping_item_authorized','create_shopping_list_authorized','update_shopping_list_group_authorized','add_reminder_item_authorized','create_reminder_list_authorized','update_reminder_list_group_authorized','get_my_list_ids']::text[])
           or p.prosrc ~ '\mshopping_(lists|items)\M')
      and not (p.oid = any(v_oids))
  ) then
    raise exception 'Unexpected reminder storage function dependency or overload';
  end if;

  alter table public.shopping_lists rename to reminder_lists;
  alter table public.shopping_items rename to reminder_items;
  alter table public.reminder_items rename constraint shopping_items_checked_by_fkey to reminder_items_checked_by_fkey;
  alter table public.reminder_items rename constraint shopping_items_created_by_fkey to reminder_items_created_by_fkey;
  alter table public.reminder_items rename constraint shopping_items_list_id_fkey to reminder_items_list_id_fkey;
  alter table public.reminder_items rename constraint shopping_items_pkey to reminder_items_pkey;
  alter table public.reminder_lists rename constraint shopping_lists_created_by_fkey to reminder_lists_created_by_fkey;
  alter table public.reminder_lists rename constraint shopping_lists_family_id_fkey to reminder_lists_family_id_fkey;
  alter table public.reminder_lists rename constraint shopping_lists_pkey to reminder_lists_pkey;
  alter table public.reminder_lists rename constraint shopping_lists_reminder_group_family_fkey to reminder_lists_reminder_group_family_fkey;
  alter table public.reminder_lists rename constraint shopping_lists_type_check to reminder_lists_type_check;
  alter trigger shopping_lists_prevent_scope_change on public.reminder_lists rename to reminder_lists_prevent_scope_change;

  for v_plan in select value from jsonb_array_elements(v_pending)
                  where value->>'kind' = 'function'
  loop
    if v_plan->>'src' <> v_plan->>'dst' then
      execute format('alter function public.%I(%s) rename to %I',
                     v_plan->>'src', v_plan->>'args', v_plan->>'dst');
    end if;
    execute v_plan->>'sql';
    v_after := pg_catalog.to_regprocedure('public.' || (v_plan->>'dst') || '(' || (v_plan->>'args') || ')');
    if v_after is distinct from (v_plan->>'oid')::oid or exists (
      select from pg_catalog.pg_proc p where p.oid = v_after and
        ((to_jsonb(p) - 'proname' - 'prosrc') is distinct from v_plan->'before'
         or pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.pg_get_functiondef(v_after), 'UTF8')), 'hex')
            <> v_plan->>'post_sha')
    ) then
      raise exception 'Reminder storage function postcheck failed: %', v_plan->>'dst';
    end if;
  end loop;

  for v_plan in select value from jsonb_array_elements(v_pending)
                  where value->>'kind' = 'relation'
  loop
    v_after := pg_catalog.to_regclass('public.' || (v_plan->>'dst'));
    if v_after is distinct from (v_plan->>'oid')::oid or exists (
      select from pg_catalog.pg_class c where c.oid = v_after and
        ((to_jsonb(c) - 'relname') is distinct from v_plan->'before')
    ) then
      raise exception 'Reminder storage relation postcheck failed: %', v_plan->>'dst';
    end if;
  end loop;

  -- Legacy compatibility views: auto-updatable, security_invoker=true so RLS/triggers/ACL run as caller.
  execute $view$
    create view public.shopping_lists
    with (security_invoker = true) as
    select id, family_id, created_by, name, created_at, type, sort_order, reminder_group_id
    from public.reminder_lists
  $view$;
  execute $view$
    create view public.shopping_items
    with (security_invoker = true) as
    select id, list_id, created_by, name, is_checked, checked_by, checked_at, sort_order, created_at
    from public.reminder_items
  $view$;

  revoke all on public.shopping_lists from public, anon, authenticated;
  revoke all on public.shopping_items from public, anon, authenticated;
  grant select, update, delete on public.shopping_lists to authenticated;
  grant select, update, delete on public.shopping_items to authenticated;
  grant all on public.shopping_lists to service_role;
  grant all on public.shopping_items to service_role;

  -- Legacy RPC wrappers: SECURITY INVOKER delegates to the renamed SECURITY DEFINER RPCs.
  execute $fn$
    create function public.create_shopping_list_authorized(
      p_actor_user_id uuid,
      p_family_id uuid,
      p_name text,
      p_type text,
      p_reminder_group_id uuid default null
    )
    returns public.reminder_lists
    language sql
    security invoker
    set search_path = public, pg_catalog
    as $body$
      select public.create_reminder_list_authorized(
        p_actor_user_id,
        p_family_id,
        p_name,
        p_type,
        p_reminder_group_id
      );
    $body$
  $fn$;

  execute $fn$
    create function public.update_shopping_list_group_authorized(
      p_actor_user_id uuid,
      p_list_id uuid,
      p_reminder_group_id uuid default null
    )
    returns public.reminder_lists
    language sql
    security invoker
    set search_path = public, pg_catalog
    as $body$
      select public.update_reminder_list_group_authorized(
        p_actor_user_id,
        p_list_id,
        p_reminder_group_id
      );
    $body$
  $fn$;

  execute $fn$
    create function public.add_shopping_item_authorized(
      p_actor_user_id uuid,
      p_list_id uuid,
      p_name text,
      p_after_item_id uuid default null
    )
    returns public.reminder_items
    language sql
    security invoker
    set search_path = public, pg_catalog
    as $body$
      select public.add_reminder_item_authorized(
        p_actor_user_id,
        p_list_id,
        p_name,
        p_after_item_id
      );
    $body$
  $fn$;

  revoke all on function public.create_shopping_list_authorized(uuid, uuid, text, text, uuid) from public, anon;
  grant execute on function public.create_shopping_list_authorized(uuid, uuid, text, text, uuid) to authenticated, service_role;
  revoke all on function public.update_shopping_list_group_authorized(uuid, uuid, uuid) from public, anon;
  grant execute on function public.update_shopping_list_group_authorized(uuid, uuid, uuid) to authenticated, service_role;
  revoke all on function public.add_shopping_item_authorized(uuid, uuid, text, uuid) from public, anon;
  grant execute on function public.add_shopping_item_authorized(uuid, uuid, text, uuid) to authenticated, service_role;

  -- Postcheck compatibility views and RPC wrapper privileges.
  for v_tbl in select * from (values ('shopping_lists'), ('shopping_items')) as v(name)
  loop
    select * into strict v_rel from pg_catalog.pg_class
    where oid = pg_catalog.to_regclass('public.' || v_tbl.name);
    if v_rel.relkind <> 'v'
       or not (coalesce(v_rel.reloptions, '{}'::text[]) @> array['security_invoker=true'])
       or pg_catalog.has_table_privilege('anon', v_rel.oid, 'SELECT, INSERT, UPDATE, DELETE')
       or pg_catalog.has_table_privilege('authenticated', v_rel.oid, 'INSERT, TRUNCATE')
       or not pg_catalog.has_table_privilege('authenticated', v_rel.oid, 'SELECT, UPDATE, DELETE')
       or not pg_catalog.has_table_privilege('service_role', v_rel.oid, 'SELECT, INSERT, UPDATE, DELETE') then
      raise exception 'Legacy compatibility view postcheck failed: %', v_tbl.name;
    end if;
  end loop;

  for v_fn in select * from (values
      ('create_shopping_list_authorized(uuid,uuid,text,text,uuid)'),
      ('update_shopping_list_group_authorized(uuid,uuid,uuid)'),
      ('add_shopping_item_authorized(uuid,uuid,text,uuid)')
    ) as w(sig)
  loop
    v_after := pg_catalog.to_regprocedure('public.' || v_fn.sig);
    if v_after is null
       or (select prosecdef from pg_catalog.pg_proc where oid = v_after)
       or pg_catalog.has_function_privilege('anon', v_after, 'EXECUTE')
       or not pg_catalog.has_function_privilege('authenticated', v_after, 'EXECUTE')
       or not pg_catalog.has_function_privilege('service_role', v_after, 'EXECUTE') then
      raise exception 'Legacy wrapper RPC postcheck failed: %', v_fn.sig;
    end if;
  end loop;

  perform pg_catalog.pg_notify('pgrst', 'reload schema');
end
$koko_reminder_storage$;
