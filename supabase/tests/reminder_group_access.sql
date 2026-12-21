-- Run via the in-memory database runner in ./runner, never on a linked database.
begin;
do $$
declare
  v_owner uuid := gen_random_uuid();
  v_member uuid := gen_random_uuid();
  v_peer uuid := gen_random_uuid();
  v_other uuid := gen_random_uuid();
  v_family uuid;
  v_other_family uuid;
  v_invite text;
  v_group public.reminder_groups;
  v_shared public.shopping_lists;
  v_private public.shopping_lists;
  v_other_list public.shopping_lists;
  v_shared_item public.shopping_items;
  v_private_item public.shopping_items;
  v_case record;
  v_expected integer[];
  v_actual integer[];
  v_private_updates integer;
  v_shared_updates integer;
  v_phase integer;
begin
  if current_setting('koko.test_fixture', true) is distinct from 'ephemeral-pglite' then
    raise exception 'Use the in-memory reminder group test runner';
  end if;

  insert into auth.users (id, email)
    select u, u::text || '@example.invalid'
    from unnest(array[v_owner, v_member, v_peer, v_other]) as ids(u);
  insert into public.allowed_emails (email, app_role)
    select u::text || '@example.invalid', 'member'
    from unnest(array[v_owner, v_member, v_peer, v_other]) as ids(u);
  v_family := public.create_family_with_name(v_owner, 'DB-FIXTURE-171-A');
  v_other_family := public.create_family_with_name(v_other, 'DB-FIXTURE-171-B');
  select invite_code into strict v_invite from public.families where id = v_family;
  perform public.join_family_by_invite_code(v_member, v_invite, 'Group member');
  perform public.join_family_by_invite_code(v_peer, v_invite, 'Other family member');

  -- Use the same role and RPCs as the signed-in app for group/list/item setup.
  set local role authenticated;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  v_group := public.create_reminder_group_with_members_authorized(
    v_owner, v_family, 'Private group', '#3b82f6', array[v_member]
  );
  v_private := public.create_shopping_list_authorized(v_owner, v_family, 'Private list', 'strikethrough', v_group.id);
  v_shared := public.create_shopping_list_authorized(v_owner, v_family, 'Family list', 'strikethrough', null);
  v_private_item := public.add_shopping_item_authorized(v_owner, v_private.id, 'Private item', null);
  v_shared_item := public.add_shopping_item_authorized(v_owner, v_shared.id, 'Family item', null);

  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_other, 'role', 'authenticated')::text, true);
  v_other_list := public.create_shopping_list_authorized(v_other, v_other_family, 'Other family list', 'strikethrough', null);
  reset role;

  -- Check owner/member/peer/other-family before and after swapping the group member.
  -- Each case still has its normal family access, independently of group access.
  for v_phase in 1..2 loop
    if v_phase = 2 then
      set local role authenticated;
      perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
      perform public.update_reminder_group_with_members_authorized(
        v_owner, v_group.id, 'Private group', '#3b82f6', array[v_peer]
      );
      reset role;
    end if;

    for v_case in
      select * from (values
        ('owner', v_owner, true, true, false),
        ('original group member', v_member, v_phase = 1, true, false),
        ('original non-member', v_peer, v_phase = 2, true, false),
        ('other family', v_other, false, false, true)
      ) as cases(label, user_id, in_group, in_family, in_other_family)
    loop
      v_expected := array[
        v_case.in_group::integer, 2 * v_case.in_group::integer,
        v_case.in_group::integer, v_case.in_group::integer,
        v_case.in_family::integer, v_case.in_family::integer, v_case.in_other_family::integer
      ];
      set local role authenticated;
      perform set_config('request.jwt.claims', jsonb_build_object('sub', v_case.user_id, 'role', 'authenticated')::text, true);
      select array[
        (select count(*)::int from public.reminder_groups where id = v_group.id),
        (select count(*)::int from public.reminder_group_members where reminder_group_id = v_group.id),
        (select count(*)::int from public.shopping_lists where id = v_private.id),
        (select count(*)::int from public.shopping_items where id = v_private_item.id),
        (select count(*)::int from public.shopping_lists where id = v_shared.id),
        (select count(*)::int from public.shopping_items where id = v_shared_item.id),
        (select count(*)::int from public.shopping_lists where id = v_other_list.id)
      ] into v_actual;
      if v_actual is distinct from v_expected then
        raise exception 'Phase %, %: group/roster/private list/private item/shared list/shared item/other list counts %, expected %',
          v_phase, v_case.label, v_actual, v_expected;
      end if;

      update public.shopping_items set is_checked = not is_checked where id = v_private_item.id;
      get diagnostics v_private_updates = row_count;
      update public.shopping_items set is_checked = not is_checked where id = v_shared_item.id;
      get diagnostics v_shared_updates = row_count;
      if v_private_updates <> v_case.in_group::integer or v_shared_updates <> v_case.in_family::integer then
        raise exception 'Phase %, %: unexpected permissions for ordinary item edits', v_phase, v_case.label;
      end if;
      reset role;
    end loop;
  end loop;

  set local role authenticated;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_peer, 'role', 'authenticated')::text, true);
  begin
    perform public.update_reminder_group_with_members_authorized(
      v_peer, v_group.id, 'Unauthorized rename', '#3b82f6', null
    );
    raise exception 'A regular group member could manage the group';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_member, 'role', 'authenticated')::text, true);
  begin
    insert into public.shopping_lists (family_id, created_by, name, type)
      values (v_family, v_member, 'Directly created family list', 'strikethrough');
    raise exception 'A family member could create a list outside the authorized RPC';
  exception when insufficient_privilege then null;
  end;

  begin
    perform public.update_shopping_list_group_authorized(v_member, v_shared.id, v_group.id);
    raise exception 'A non-member could move a shared list into the private group';
  exception when insufficient_privilege then null;
  end;

  begin
    perform public.update_shopping_list_group_authorized(v_member, v_private.id, null);
    raise exception 'A non-member could change the scope of a private list';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  -- An ordinary edit remains available, but scope changes must use the RPC.
  update public.shopping_lists set name = 'Renamed family list' where id = v_shared.id;
  if not found then
    raise exception 'Owner could not make an ordinary list edit';
  end if;
  begin
    update public.shopping_lists set reminder_group_id = v_group.id where id = v_shared.id;
    raise exception 'Owner could change list scope outside the authorized RPC';
  exception when insufficient_privilege then null;
  end;

  if not exists (select 1 from public.shopping_lists where id = v_shared.id and reminder_group_id is null and name = 'Renamed family list')
     or not exists (select 1 from public.shopping_lists where id = v_private.id and reminder_group_id = v_group.id)
     or not exists (select 1 from public.reminder_groups where id = v_group.id and name = 'Private group') then
    raise exception 'A refused request changed a list or the group';
  end if;

  begin
    delete from public.reminder_groups where id = v_group.id;
    raise exception 'A group that still contains lists should not be deleted';
  exception when foreign_key_violation then null;
  end;
  if not exists (select 1 from public.shopping_lists where id = v_private.id and reminder_group_id = v_group.id)
     or not exists (select 1 from public.shopping_items where id = v_private_item.id and list_id = v_private.id) then
    raise exception 'Refused group deletion changed the private list or item';
  end if;

  -- A permitted scope change still works, without recreating the list or its items.
  v_shared := public.update_shopping_list_group_authorized(v_owner, v_shared.id, v_group.id);
  if v_shared.reminder_group_id is distinct from v_group.id then
    raise exception 'Owner could not move the shared list into the group';
  end if;
  v_shared := public.update_shopping_list_group_authorized(v_owner, v_shared.id, null);
  if v_shared.reminder_group_id is not null
     or not exists (select 1 from public.shopping_items where id = v_shared_item.id and list_id = v_shared.id) then
    raise exception 'Returning a list to family scope did not preserve its item';
  end if;
  reset role;
end
$$;
rollback;
