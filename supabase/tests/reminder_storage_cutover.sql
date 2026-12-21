-- Phased cutover compatibility & dual-name contract rehearsal (in-memory PGlite only).
-- Verifies legacy shopping_* views/RPCs and new reminder_* tables/RPCs operate on the same physical rows,
-- enforce identical RLS, triggers, and direct-INSERT restrictions, and preserve all IDs and writes.
begin;
do $$
declare
  v_owner uuid := gen_random_uuid();
  v_peer uuid := gen_random_uuid();
  v_other uuid := gen_random_uuid();
  v_family uuid;
  v_other_family uuid;
  v_invite text;
  v_group public.reminder_groups;
  v_legacy_list public.reminder_lists;
  v_new_list public.reminder_lists;
  v_item_a public.reminder_items;
  v_item_b public.reminder_items;
  v_item_c public.reminder_items;
  v_renamed_id uuid;
  v_deleted_id uuid;
  v_count integer;
begin
  if current_setting('koko.test_fixture', true) is distinct from 'ephemeral-pglite' then
    raise exception 'Use the in-memory test runner';
  end if;

  insert into auth.users (id, email)
    select u, u::text || '@example.invalid'
    from unnest(array[v_owner, v_peer, v_other]) as ids(u);
  insert into public.allowed_emails (email, app_role)
    select u::text || '@example.invalid', 'member'
    from unnest(array[v_owner, v_peer, v_other]) as ids(u);
  v_family := public.create_family_with_name(v_owner, 'DB-FIXTURE-271-A');
  v_other_family := public.create_family_with_name(v_other, 'DB-FIXTURE-271-B');
  select invite_code into strict v_invite from public.families where id = v_family;
  perform public.join_family_by_invite_code(v_peer, v_invite, 'Peer');

  set local role authenticated;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner, 'role', 'authenticated')::text, true);

  v_group := public.create_reminder_group_with_members_authorized(
    v_owner, v_family, 'Private 271', '#3b82f6', array[]::uuid[]
  );

  -- 1. Legacy RPC creates a list; visible immediately through both reminder_lists and shopping_lists with same ID.
  v_legacy_list := public.create_shopping_list_authorized(v_owner, v_family, 'Legacy list', 'strikethrough', null);
  v_new_list := public.create_reminder_list_authorized(v_owner, v_family, 'New list', 'delete', v_group.id);

  if not exists (select 1 from public.reminder_lists where id = v_legacy_list.id and name = 'Legacy list')
     or not exists (select 1 from public.shopping_lists where id = v_new_list.id and name = 'New list') then
    raise exception 'Dual-name list visibility mismatch after creation';
  end if;

  -- 2. Legacy and new item creation RPCs including inline anchor insertion.
  v_item_a := public.add_shopping_item_authorized(v_owner, v_legacy_list.id, 'Milk', null);
  v_item_b := public.add_reminder_item_authorized(v_owner, v_legacy_list.id, 'Bread', v_item_a.id);
  v_item_c := public.add_shopping_item_authorized(v_owner, v_legacy_list.id, 'Eggs', v_item_a.id);

  if (select array_agg(id order by sort_order) from public.shopping_items where list_id = v_legacy_list.id)
     is distinct from array[v_item_a.id, v_item_c.id, v_item_b.id] then
    raise exception 'Inline anchor ordering mismatch across legacy/new item RPCs';
  end if;

  -- 3. Legacy view UPDATE with RETURNING (list rename, list reorder, item check, item rename, item reorder).
  update public.shopping_lists
  set name = 'Legacy renamed'
  where id = v_legacy_list.id and family_id = v_family
  returning id into v_renamed_id;
  if v_renamed_id is distinct from v_legacy_list.id
     or not exists (select 1 from public.reminder_lists where id = v_legacy_list.id and name = 'Legacy renamed') then
    raise exception 'Legacy view list rename failed or did not update reminder_lists';
  end if;

  update public.shopping_lists set sort_order = 5 where id = v_legacy_list.id;
  if not exists (select 1 from public.reminder_lists where id = v_legacy_list.id and sort_order = 5) then
    raise exception 'Legacy view list reorder failed';
  end if;

  update public.shopping_items
  set is_checked = true, checked_by = v_owner, checked_at = now()
  where id = v_item_a.id;
  update public.shopping_items set name = 'Oat Milk', sort_order = 9 where id = v_item_a.id;
  if not exists (
    select 1 from public.reminder_items
    where id = v_item_a.id and is_checked = true and checked_by = v_owner and name = 'Oat Milk' and sort_order = 9
  ) then
    raise exception 'Legacy view item check/rename/reorder failed';
  end if;

  -- 4. Direct view scope update is blocked by trigger; legacy RPC group move works and preserves ID and items.
  begin
    update public.shopping_lists set reminder_group_id = v_group.id where id = v_legacy_list.id;
    raise exception 'Legacy view bypassed reminder_lists_prevent_scope_change trigger';
  exception when insufficient_privilege then null;
  end;

  v_legacy_list := public.update_shopping_list_group_authorized(v_owner, v_legacy_list.id, v_group.id);
  if v_legacy_list.reminder_group_id is distinct from v_group.id then
    raise exception 'Legacy group update RPC failed';
  end if;
  -- Reset transaction-local flag to simulate a fresh HTTP request transaction.
  perform set_config('app.allow_reminder_list_scope_change', '', true);
  begin
    update public.shopping_lists set reminder_group_id = null where id = v_legacy_list.id;
    raise exception 'Legacy view bypassed reminder_lists_prevent_scope_change trigger after RPC';
  exception when insufficient_privilege then null;
  end;

  -- 5. Direct INSERT through legacy compatibility views is blocked (same as physical tables).
  begin
    insert into public.shopping_lists (family_id, created_by, name, type)
      values (v_family, v_owner, 'Direct view insert', 'strikethrough');
    raise exception 'Direct INSERT into shopping_lists view was allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.shopping_items (list_id, created_by, name)
      values (v_legacy_list.id, v_owner, 'Direct view item');
    raise exception 'Direct INSERT into shopping_items view was allowed';
  exception when insufficient_privilege then null;
  end;

  -- 6. RLS on compatibility views: non-member peer and other family see 0 private rows and update 0 rows.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_peer, 'role', 'authenticated')::text, true);
  select count(*) into v_count from public.shopping_lists where id = v_legacy_list.id;
  if v_count <> 0 then raise exception 'Non-member read private list via shopping_lists view'; end if;
  select count(*) into v_count from public.shopping_items where id = v_item_a.id;
  if v_count <> 0 then raise exception 'Non-member read private item via shopping_items view'; end if;
  update public.shopping_lists set name = 'Hijacked' where id = v_legacy_list.id;
  get diagnostics v_count = row_count;
  if v_count <> 0 then raise exception 'Non-member updated private list via shopping_lists view'; end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_other, 'role', 'authenticated')::text, true);
  select count(*) into v_count from public.shopping_lists where family_id = v_family;
  if v_count <> 0 then raise exception 'Other family read lists via shopping_lists view'; end if;
  select count(*) into v_count from public.shopping_items where list_id = v_legacy_list.id;
  if v_count <> 0 then raise exception 'Other family read items via shopping_items view'; end if;

  -- 7. Single delete with RETURNING and bulk delete via legacy view.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  delete from public.shopping_items where list_id = v_legacy_list.id and id = v_item_b.id returning id into v_deleted_id;
  if v_deleted_id is distinct from v_item_b.id
     or exists (select 1 from public.reminder_items where id = v_item_b.id) then
    raise exception 'Legacy view single item delete failed';
  end if;

  delete from public.shopping_items where list_id = v_legacy_list.id;
  if exists (select 1 from public.reminder_items where list_id = v_legacy_list.id) then
    raise exception 'Legacy view bulk item delete failed';
  end if;

  delete from public.shopping_lists where family_id = v_family and id = v_legacy_list.id returning id into v_deleted_id;
  if v_deleted_id is distinct from v_legacy_list.id
     or exists (select 1 from public.reminder_lists where id = v_legacy_list.id) then
    raise exception 'Legacy view list delete failed';
  end if;

  reset role;
end
$$;
rollback;
