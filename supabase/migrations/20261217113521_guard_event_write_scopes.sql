-- KoKo recurring event guard, one atomically executed PostgreSQL statement.
-- The runner must set a bounded statement_timeout before this statement starts.
-- This closes partially applied guard DDL, not the separate hosted migration ledger.
do $koko_guard_one$
declare
  v_statement_timeout_ms bigint;
  v_lock_timeout_ms bigint;
begin
  if pg_catalog.current_setting('server_version_num')::integer < 170000 then
    raise exception 'Event-scope guard requires PostgreSQL 17 or newer';
  end if;
  select setting::bigint into strict v_statement_timeout_ms
    from pg_catalog.pg_settings where name = 'statement_timeout' and unit = 'ms';
  if v_statement_timeout_ms < 1 or v_statement_timeout_ms > 120000 then
    raise exception 'Event-scope guard requires an existing statement_timeout of 1 to 120000 ms';
  end if;
  if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('koko:event-scope-guard:20261217013000', 0)) then
    raise exception 'Event-scope guard is busy; no changes were attempted';
  end if;
  select setting::bigint into strict v_lock_timeout_ms
    from pg_catalog.pg_settings where name = 'lock_timeout' and unit = 'ms';
  if v_lock_timeout_ms = 0 or v_lock_timeout_ms > 2000 then
    perform pg_catalog.set_config('lock_timeout', '2s', true);
  end if;
  perform pg_catalog.set_config('search_path', 'public, pg_catalog', true);
  if pg_catalog.to_regprocedure('public.lock_event_for_scoped_write(uuid)') is not null
    or pg_catalog.to_regprocedure('public.assert_event_write_scope(uuid,uuid,uuid)') is not null
    or pg_catalog.to_regprocedure('public.assert_scoped_event_write(uuid,public.events,text,date,boolean,uuid,boolean)') is not null
    or pg_catalog.to_regprocedure('public.get_following_event_rule_authorized(uuid,uuid,date)') is not null then
    raise exception 'Event-scope guard already present or schema is partially guarded';
  end if;
  execute $koko_reviewed_step_1$create function public.lock_event_for_scoped_write(p_event_id uuid)
returns public.events
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_series_id uuid;
  v_event public.events%rowtype;
begin
  select e.series_id into v_series_id from public.events e where e.id = p_event_id;
  if not found then raise exception 'not_found'; end if;

  -- Series writers acquire the parent before the anchor and affected occurrences.
  if v_series_id is not null then
    perform 1 from public.recurrence_series rs where rs.id = v_series_id for update;
    if not found then raise exception 'not_found'; end if;
  end if;

  select * into v_event from public.events e where e.id = p_event_id for update;
  if not found or v_event.series_id is distinct from v_series_id then
    raise exception 'not_found';
  end if;
  return v_event;
end
$$;$koko_reviewed_step_1$;
  execute $koko_reviewed_step_2$

create function public.assert_event_write_scope(p_actor uuid, p_family uuid, p_calendar uuid)
returns void
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if p_calendar is null then
    perform 1 from public.family_members fm
    where fm.family_id = p_family and fm.user_id = p_actor
    for share of fm;
  else
    -- An explicit calendar share remains independent of current family membership.
    perform 1 from public.calendars c
    join public.calendar_members cm on cm.calendar_id = c.id
    where c.id = p_calendar and c.family_id = p_family and cm.user_id = p_actor
    for share of c, cm;
  end if;
  if not found then raise exception 'forbidden'; end if;
end
$$;$koko_reviewed_step_2$;
  execute $koko_reviewed_step_3$

create function public.assert_scoped_event_write(
  p_actor uuid, p_event public.events, p_scope text,
  p_anchor_date date, p_has_destination boolean, p_destination uuid,
  p_include_cancelled boolean
)
returns void
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_series public.recurrence_series%rowtype;
  v_scope record;
begin
  if public.get_app_access(p_actor)->>'app_role' is null then
    raise exception 'forbidden';
  end if;

  perform public.assert_event_write_scope(p_actor, p_event.family_id, p_event.calendar_id);
  if p_has_destination then
    -- NULL is the family-wide destination, not permission to skip the check.
    perform public.assert_event_write_scope(p_actor, p_event.family_id, p_destination);
  end if;

  if p_scope = 'single' then return; end if;
  if p_scope is null or p_scope not in ('following', 'all') then
    raise exception 'invalid_scope';
  end if;
  if p_scope = 'following' and p_anchor_date is null then
    raise exception 'anchor_required';
  end if;
  if p_event.series_id is null then raise exception 'not_series_event'; end if;

  select * into v_series from public.recurrence_series rs
  where rs.id = p_event.series_id for update;
  if not found or v_series.deleted_at is not null then raise exception 'not_found'; end if;
  if v_series.family_id is distinct from p_event.family_id then raise exception 'forbidden'; end if;
  perform public.assert_event_write_scope(p_actor, v_series.family_id, v_series.calendar_id);

  -- Lock the complete set first. Then check every distinct scope, not just the anchor.
  perform 1 from public.events e
  where e.series_id = p_event.series_id
    and (p_include_cancelled or not e.is_cancelled)
    and (p_scope = 'all' or e.series_occurrence_date >= p_anchor_date)
  order by e.id for update of e;
  for v_scope in
    select distinct e.family_id, e.calendar_id from public.events e
    where e.series_id = p_event.series_id
      and (p_include_cancelled or not e.is_cancelled)
      and (p_scope = 'all' or e.series_occurrence_date >= p_anchor_date)
    order by e.family_id, e.calendar_id
  loop
    if v_scope.family_id is distinct from v_series.family_id then raise exception 'forbidden'; end if;
    perform public.assert_event_write_scope(p_actor, v_scope.family_id, v_scope.calendar_id);
  end loop;
end
$$;$koko_reviewed_step_3$;
  execute $koko_reviewed_step_4$

revoke all on function public.lock_event_for_scoped_write(uuid),
  public.assert_event_write_scope(uuid, uuid, uuid),
  public.assert_scoped_event_write(uuid, public.events, text, date, boolean, uuid, boolean)
from public, anon, authenticated, service_role;$koko_reviewed_step_4$;
  execute $koko_reviewed_step_5$

-- Patch each approved writer in place. Preserve owner, RPC signature, grants and
-- recurrence algorithms. Fail the migration as a whole if any expected body differs.
do $guard$
declare
  v_patch record;
  v_writer pg_catalog.pg_proc%rowtype;
  v_expected_count constant integer := 10;
  v_owner oid := (current_user::regrole)::oid;
  v_service oid := 'service_role'::regrole::oid;
  v_oids oid[] := '{}'::oid[];
  v_definition text;
  v_lock text;
  v_injection text;
begin
  -- Canonical CREATE FUNCTION fingerprints, generated after applying the checked
  -- in migrations in PostgreSQL. Include arg names/defaults, result, full body,
  -- language and settings, including old overloads still in migration history.
  for v_patch in select * from (values
    ('convert_event_to_recurring_series_authorized(uuid,uuid,uuid,text,text,timestamp with time zone,timestamp with time zone,date,date,boolean,integer[],text,integer,integer[],integer,date,text,date,boolean)', '8b06a00b8858efba6a744378be943dce', 'multi', 'single', false, 'true', 'p_calendar_id', 'null'),
    ('convert_lunar_event_to_recurring_series_authorized(uuid,uuid,uuid,text,text,timestamp with time zone,timestamp with time zone,date,date,boolean,integer[],integer,integer,boolean,date,date[],text,date,boolean)', 'f44929acae42bda5e5b10a5097b0a27d', 'locked', 'single', false, 'true', 'p_calendar_id', 'null'),
    ('delete_event_authorized(uuid,uuid)', '943d39ecbc4833c0d909ffbbe7d3c283', 'lower', 'single', false, 'false', 'null', 'null'),
    ('delete_series_authorized(uuid,uuid,text,date)', 'bd9b9977ef45f5941079282da131d5af', 'unlocked', null, true, 'false', 'null', 'p_anchor_occurrence_date'),
    ('split_lunar_recurring_series_following_authorized(uuid,uuid,date,date,text,text,boolean,timestamp with time zone,timestamp with time zone,boolean,boolean,uuid,boolean,integer[],text,boolean,integer,integer,boolean,date,date[],boolean,boolean)', 'edf71371d5152a456ff5c3f912ea4f75', 'locked', 'following', true, 'p_has_calendar_id', 'p_calendar_id', 'p_anchor_occurrence_date'),
    ('split_recurring_series_following_authorized(uuid,uuid,date,date,text,text,boolean,timestamp with time zone,timestamp with time zone,boolean,boolean,uuid,boolean,integer[],text,boolean,text,integer,integer[],integer,date,boolean,boolean)', '29f5206365e834c74a984dfcedacb68c', 'locked', 'following', true, 'p_has_calendar_id', 'p_calendar_id', 'p_anchor_occurrence_date'),
    ('update_event_authorized(uuid,uuid,text,text,boolean,timestamp with time zone,timestamp with time zone,boolean,boolean,uuid,boolean,integer[])', '614149f28e13bfe2857a77089309d3e1', 'lower', 'single', false, 'p_has_calendar_id', 'p_calendar_id', 'null'),
    ('update_event_authorized(uuid,uuid,text,text,boolean,timestamp with time zone,timestamp with time zone,boolean,boolean,uuid,boolean,integer[],text,boolean,boolean)', '99a966e1698d1010434c5c937d892909', 'locked', 'single', false, 'p_has_calendar_id', 'p_calendar_id', 'null'),
    ('update_series_authorized(uuid,uuid,text,date,text,text,boolean,timestamp with time zone,timestamp with time zone,boolean,time without time zone,time without time zone,boolean,uuid,boolean,integer[])', 'd80a1503305fa55e15daa15be762f239', 'unlocked', null, false, 'p_has_calendar_id', 'p_calendar_id', 'p_anchor_occurrence_date'),
    ('update_series_authorized(uuid,uuid,text,date,text,text,boolean,timestamp with time zone,timestamp with time zone,boolean,time without time zone,time without time zone,boolean,uuid,boolean,integer[],text,boolean,boolean)', 'a5fe015285b3dbd834941510c631fb89', 'locked', null, false, 'p_has_calendar_id', 'p_calendar_id', 'p_anchor_occurrence_date')
  ) as p(signature, fingerprint, marker, scope, include_cancelled, has_destination, destination, anchor_date)
  loop
    select * into v_writer from pg_catalog.pg_proc
    where oid = pg_catalog.to_regprocedure('public.' || v_patch.signature);
    if not found or not v_writer.prosecdef or v_writer.proowner <> v_owner then
      raise exception 'Unverified event writer/owner: %', v_patch.signature;
    end if;
    v_oids := array_append(v_oids, v_writer.oid);
    if pg_catalog.has_function_privilege('anon', v_writer.oid, 'EXECUTE')
      or pg_catalog.has_function_privilege('authenticated', v_writer.oid, 'EXECUTE')
      or not pg_catalog.has_function_privilege('service_role', v_writer.oid, 'EXECUTE')
      or exists (
        select 1
        from pg_catalog.aclexplode(coalesce(v_writer.proacl, pg_catalog.acldefault('f', v_owner))) a
        where a.privilege_type = 'EXECUTE'
          and (a.grantee not in (v_owner, v_service) or (a.grantee = v_service and a.is_grantable))
      ) then
      raise exception 'Unexpected event writer execute grants: %', v_patch.signature;
    end if;
    v_definition := pg_catalog.pg_get_functiondef(v_writer.oid);
    if pg_catalog.md5(v_definition) <> v_patch.fingerprint then
      raise exception 'Event writer definition differs from reviewed baseline: %', v_patch.signature;
    end if;
    v_lock := case v_patch.marker
      when 'multi' then E'SELECT * INTO v_event\n  FROM events\n  WHERE id = p_event_id\n  FOR UPDATE;'
      when 'locked' then 'SELECT * INTO v_event FROM events WHERE id = p_event_id FOR UPDATE;'
      when 'unlocked' then 'SELECT * INTO v_event FROM events WHERE id = p_event_id;'
      when 'lower' then 'select * into v_event from events where id = p_event_id;'
    end;
    if length(v_definition) - length(replace(v_definition, v_lock, '')) <> length(v_lock) then
      raise exception 'Unexpected event lock in %', v_patch.signature;
    end if;
    v_injection := format(
      'SELECT * INTO v_event FROM public.lock_event_for_scoped_write(p_event_id);%s  PERFORM public.assert_scoped_event_write(p_actor_user_id, v_event, %s, %s, %s, %s, %L);',
      chr(10), coalesce(quote_literal(v_patch.scope), 'p_scope'), v_patch.anchor_date,
      v_patch.has_destination, v_patch.destination, v_patch.include_cancelled
    );
    execute replace(v_definition, v_lock, v_injection);
  end loop;
  if cardinality(v_oids) <> v_expected_count or exists (
    select 1 from pg_catalog.pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in (select w.proname from pg_catalog.pg_proc w where w.oid = any(v_oids))
      and not (p.oid = any(v_oids))
  ) then
    raise exception 'Unexpected event writer overload';
  end if;
end
$guard$;$koko_reviewed_step_5$;
  execute $koko_reviewed_step_6$

-- The API needs the stored lunar/solar rule to prepare following edits.
-- Do not fetch it with an unconstrained service_role table read.
create function public.get_following_event_rule_authorized(
  p_actor_user_id uuid, p_event_id uuid, p_anchor_date date
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_event public.events%rowtype;
  v_rule record;
begin
  select * into v_event from public.lock_event_for_scoped_write(p_event_id);
  perform public.assert_scoped_event_write(
    p_actor_user_id, v_event, 'following', p_anchor_date, false, null, true
  );
  select rr.freq, rr.interval, rr.end_date, rr.lunar_month, rr.lunar_day, rr.lunar_leap
  into v_rule from public.recurrence_rules rr
  join public.recurrence_series rs on rs.rule_id = rr.id
  where rs.id = v_event.series_id;
  if not found then raise exception 'not_found'; end if;
  return to_jsonb(v_rule);
end
$$;$koko_reviewed_step_6$;
  execute $koko_reviewed_step_7$

revoke all on function public.get_following_event_rule_authorized(uuid, uuid, date) from public, anon, authenticated;$koko_reviewed_step_7$;
  execute $koko_reviewed_step_8$
grant execute on function public.get_following_event_rule_authorized(uuid, uuid, date) to service_role;$koko_reviewed_step_8$;
  execute $koko_reviewed_step_9$

-- These are caller-private helpers. Existing writers use their matching owner;
-- verify effective and absolute ACLs without granting access on their behalf.
do $private$
declare v_helper pg_catalog.pg_proc%rowtype;
begin
  for v_helper in select * from pg_catalog.pg_proc where oid in (
    'public.lock_event_for_scoped_write(uuid)'::regprocedure,
    'public.assert_event_write_scope(uuid,uuid,uuid)'::regprocedure,
    'public.assert_scoped_event_write(uuid,public.events,text,date,boolean,uuid,boolean)'::regprocedure
  )
  loop
    if v_helper.proowner <> (current_user::regrole)::oid
      or pg_catalog.has_function_privilege('anon', v_helper.oid, 'EXECUTE')
      or pg_catalog.has_function_privilege('authenticated', v_helper.oid, 'EXECUTE')
      or pg_catalog.has_function_privilege('service_role', v_helper.oid, 'EXECUTE')
      or exists (
        select 1 from pg_catalog.aclexplode(coalesce(v_helper.proacl, pg_catalog.acldefault('f', v_helper.proowner))) a
        where a.privilege_type = 'EXECUTE' and a.grantee <> v_helper.proowner
      )
    then raise exception 'Unsafe private event helper owner/ACL: %', v_helper.proname; end if;
  end loop;
  select * into strict v_helper from pg_catalog.pg_proc
  where oid = 'public.get_following_event_rule_authorized(uuid,uuid,date)'::regprocedure;
  if v_helper.proowner <> (current_user::regrole)::oid or not v_helper.prosecdef
    or not pg_catalog.has_function_privilege('service_role', v_helper.oid, 'EXECUTE')
    or pg_catalog.has_function_privilege('anon', v_helper.oid, 'EXECUTE')
    or pg_catalog.has_function_privilege('authenticated', v_helper.oid, 'EXECUTE')
    or exists (
      select 1 from pg_catalog.aclexplode(coalesce(v_helper.proacl, pg_catalog.acldefault('f', v_helper.proowner))) a
      where a.privilege_type = 'EXECUTE'
        and (a.grantee not in (v_helper.proowner, 'service_role'::regrole::oid)
          or (a.grantee = 'service_role'::regrole::oid and a.is_grantable))
    )
  then raise exception 'Unsafe following-event rule reader owner/ACL'; end if;
end
$private$;$koko_reviewed_step_9$;
end
$koko_guard_one$;
