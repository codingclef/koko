-- Install the dormant private photo schema and the server-only adapter.
-- Run in one migration transaction. No bucket or enrollment is created here.
-- Bound only this DDL transaction. Caller must use a fresh transaction/connection before executing.
-- These values do not govern ordinary join/photo requests, and no role/global config changes here.
set local lock_timeout='500ms';
set local statement_timeout='2s';
set local transaction_timeout='3s';

create schema koko_photo_vnext;
revoke all on schema koko_photo_vnext from public, anon, authenticated, service_role;
grant usage on schema koko_photo_vnext to service_role;

-- Lazy only for photo participants; an installation never scans or backfills the membership table.
create table koko_photo_vnext.profile_scopes (
  member_id uuid primary key,
  family_id uuid not null,
  user_id uuid not null,
  epoch uuid not null unique default gen_random_uuid()
);

create table koko_photo_vnext.slots (
  family_id uuid not null,
  kind text not null check (kind in ('cover','profile')),
  subject_id uuid not null,
  profile_enrollment uuid,
  calendar_created_at timestamptz,
  revision uuid not null default gen_random_uuid(),
  share_profile boolean not null default false,
  active_object_id uuid,
  primary key (family_id, kind, subject_id),
  check ((kind='profile' and profile_enrollment is not null and calendar_created_at is null)
    or (kind='cover' and profile_enrollment is null and calendar_created_at is not null and not share_profile))
);

create table koko_photo_vnext.objects (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null,
  kind text not null,
  subject_id uuid not null,
  state text not null check (state in ('staged','active','retired')),
  reserved_at timestamptz not null default now(),
  retired_at timestamptz,
  unique (id,family_id,kind,subject_id),
  foreign key (family_id,kind,subject_id)
    references koko_photo_vnext.slots(family_id,kind,subject_id),
  check ((state='retired')=(retired_at is not null)),
  check (retired_at is null or retired_at>=reserved_at)
);

create unique index only_one_active_object_per_slot
  on koko_photo_vnext.objects(family_id,kind,subject_id) where state='active';

alter table koko_photo_vnext.slots add foreign key
 (active_object_id,family_id,kind,subject_id) references
  koko_photo_vnext.objects(id,family_id,kind,subject_id);

alter table koko_photo_vnext.profile_scopes enable row level security;
alter table koko_photo_vnext.slots enable row level security;
alter table koko_photo_vnext.objects enable row level security;
revoke all on koko_photo_vnext.profile_scopes,koko_photo_vnext.slots,koko_photo_vnext.objects
  from public,anon,authenticated,service_role;

-- Record a *real* family change even when join's ON CONFLICT keeps family_members.id.
-- Parents use this exact lock ordering: authoritative membership row, private epoch, slot, objects.
-- This trigger does nothing on same identity/family, display-name/role edits or never-opted-in accounts.
-- Obsolete bytes are only retired logically; there is no deletion or provider acknowledgement here.
create function koko_photo_vnext.follow_member_scope()
returns trigger
language plpgsql volatile security definer set search_path=pg_catalog as $fn$
declare v_old_epoch uuid; v_at timestamptz;
begin
  if tg_op='UPDATE' and new.id is not distinct from old.id
    and new.user_id is not distinct from old.user_id
    and new.family_id is not distinct from old.family_id then return null; end if;
  select ps.epoch into v_old_epoch from koko_photo_vnext.profile_scopes ps
    where ps.member_id=old.id and ps.family_id=old.family_id and ps.user_id=old.user_id for update;
  if not found then return null; end if;

  -- Clear visible pointer first under the slot row lock. A future opening of this PK must prove
  -- no active/staged object survived before it binds the new epoch.
  update koko_photo_vnext.slots s set active_object_id=null,share_profile=false,revision=gen_random_uuid()
    where s.family_id=old.family_id and s.kind='profile' and s.subject_id=old.user_id
      and s.profile_enrollment=v_old_epoch;
  if found then
    v_at:=clock_timestamp();
    update koko_photo_vnext.objects o set state='retired',retired_at=greatest(v_at,o.reserved_at)
      where o.family_id=old.family_id and o.kind='profile' and o.subject_id=old.user_id
        and o.state in ('staged','active');
  end if;

  if tg_op='UPDATE' and new.id=old.id and new.user_id=old.user_id then
    update koko_photo_vnext.profile_scopes ps set family_id=new.family_id,epoch=gen_random_uuid()
      where ps.member_id=old.id and ps.epoch=v_old_epoch;
  else
    -- A delete or identity-row replacement removes its token completely; same-family return
    -- seeds another token only on the next explicit photo edit.
    delete from koko_photo_vnext.profile_scopes ps where ps.member_id=old.id and ps.epoch=v_old_epoch;
  end if;
  return null;
end
$fn$;
revoke all on function koko_photo_vnext.follow_member_scope() from public,anon,authenticated,service_role;

-- Every helper lives in the deliberately non-exposed schema. Actual public adapter is a separate review.
-- Photo scope is current product eligibility + authoritative calendar membership or profile enrollment.
create function koko_photo_vnext.current_scope(p_actor uuid,p_family uuid,p_kind text,p_subject uuid)
returns table (editable boolean, enrollment uuid, calendar_epoch timestamptz)
language plpgsql stable security definer set search_path=pg_catalog as $fn$
declare v_access jsonb; v_subject_access jsonb;
begin
  if p_actor is null or p_family is null or p_subject is null or p_kind is null
      or p_kind not in ('cover','profile') then return; end if;
  v_access := public.get_app_access(p_actor);
  if coalesce(v_access->>'app_role','') not in ('admin','member')
      or (v_access->>'family_id') is distinct from p_family::text then return; end if;
  if not exists (select 1 from public.family_members m where m.user_id=p_actor and m.family_id=p_family)
    then return; end if;
  if p_kind='profile' then
    v_subject_access := public.get_app_access(p_subject);
    if coalesce(v_subject_access->>'app_role','') not in ('admin','member')
        or (v_subject_access->>'family_id') is distinct from p_family::text then return; end if;
    return query select p_actor=p_subject, ps.epoch, null::timestamptz
      from public.family_members m
      left join koko_photo_vnext.profile_scopes ps
        on ps.member_id=m.id and ps.user_id=m.user_id and ps.family_id=m.family_id
      where m.user_id=p_subject and m.family_id=p_family;
  else
    return query select cm.role='owner', null::uuid, c.created_at
      from public.calendars c join public.calendar_members cm on cm.calendar_id=c.id and cm.user_id=p_actor
      where c.id=p_subject and c.family_id=p_family and c.created_at is not null;
  end if;
end
$fn$;
revoke all on function koko_photo_vnext.current_scope(uuid,uuid,text,uuid) from public,anon,authenticated,service_role;

-- Bind existing authority rows with short transaction-scoped read locks. Never update them.
-- Owner-only profile slot or existing calendar-owner row. Read order and production contention
-- require a separate two-connection DB review before deploying.
create function koko_photo_vnext.lock_editor(p_actor uuid,p_family uuid,p_kind text,p_subject uuid)
returns table (enrollment uuid, calendar_epoch timestamptz)
language plpgsql volatile security definer set search_path=pg_catalog as $fn$
declare v_email text; v_key uuid; v_scope record;
begin
  if p_actor is null or p_family is null or p_subject is null or p_kind is null
      or p_kind not in ('cover','profile') or (p_kind='profile' and p_actor<>p_subject)
    then raise exception 'photo_denied' using errcode='42501'; end if;
  select lower(u.email) into v_email from auth.users u where u.id=p_actor and u.deleted_at is null for share;
  if not found or v_email is null then raise exception 'photo_denied' using errcode='42501'; end if;
  perform 1 from public.allowed_emails a where a.email=v_email for share;
  if not found then raise exception 'photo_denied' using errcode='42501'; end if;
  select m.id into v_key from public.family_members m where m.user_id=p_actor and m.family_id=p_family for share;
  if not found then raise exception 'photo_denied' using errcode='42501'; end if;
  if p_kind='cover' then
    perform 1 from public.calendars c where c.id=p_subject and c.family_id=p_family for share;
    if not found then raise exception 'photo_denied' using errcode='42501'; end if;
    perform 1 from public.calendar_members cm where cm.calendar_id=p_subject and cm.user_id=p_actor and cm.role='owner' for share;
    if not found then raise exception 'photo_denied' using errcode='42501'; end if;
  end if;
  select * into v_scope from koko_photo_vnext.current_scope(p_actor,p_family,p_kind,p_subject);
  if not found or v_scope.editable is not true then raise exception 'photo_denied' using errcode='42501'; end if;
  return query select v_scope.enrollment::uuid,v_scope.calendar_epoch::timestamptz;
end
$fn$;
revoke all on function koko_photo_vnext.lock_editor(uuid,uuid,text,uuid) from public,anon,authenticated,service_role;

create function koko_photo_vnext.lock_current_slot(p_actor uuid,p_family uuid,p_kind text,p_subject uuid,p_expected uuid)
returns koko_photo_vnext.slots
language plpgsql volatile security definer set search_path=pg_catalog as $fn$
declare v_bound record; v_slot koko_photo_vnext.slots%rowtype;
begin
  select * into strict v_bound from koko_photo_vnext.lock_editor(p_actor,p_family,p_kind,p_subject);
  select s.* into v_slot from koko_photo_vnext.slots s
    where s.family_id=p_family and s.kind=p_kind and s.subject_id=p_subject for update;
  if not found or v_slot.profile_enrollment is distinct from v_bound.enrollment
    or v_slot.calendar_created_at is distinct from v_bound.calendar_epoch then
    raise exception 'photo_denied' using errcode='42501'; end if;
  if p_expected is null or v_slot.revision is distinct from p_expected then
    raise exception 'photo_revision_conflict' using errcode='40001'; end if;
  return v_slot;
end
$fn$;
revoke all on function koko_photo_vnext.lock_current_slot(uuid,uuid,text,uuid,uuid) from public,anon,authenticated,service_role;

create function koko_photo_vnext.open_empty_slot(p_actor uuid,p_family uuid,p_kind text,p_subject uuid)
returns uuid language plpgsql volatile security definer set search_path=pg_catalog as $fn$
declare v_bound record; v_slot koko_photo_vnext.slots%rowtype; v_epoch uuid; v_member uuid;
begin
  select * into strict v_bound from koko_photo_vnext.lock_editor(p_actor,p_family,p_kind,p_subject);
  if p_kind='profile' then
    -- lock_editor already holds this membership. Seeding never comes from a GET.
    select m.id into strict v_member from public.family_members m
      where m.user_id=p_actor and m.family_id=p_family;
    insert into koko_photo_vnext.profile_scopes (member_id,family_id,user_id)
      values(v_member,p_family,p_actor) on conflict (member_id) do nothing;
    select ps.epoch into v_epoch from koko_photo_vnext.profile_scopes ps
      where ps.member_id=v_member and ps.user_id=p_actor and ps.family_id=p_family for share;
    if not found then raise exception 'photo_denied' using errcode='42501'; end if;
  end if;
  insert into koko_photo_vnext.slots (family_id,kind,subject_id,profile_enrollment,calendar_created_at)
   values (p_family,p_kind,p_subject,v_epoch,v_bound.calendar_epoch) on conflict do nothing;
  select s.* into strict v_slot from koko_photo_vnext.slots s where s.family_id=p_family and s.kind=p_kind
     and s.subject_id=p_subject for update;
  if v_slot.calendar_created_at is distinct from v_bound.calendar_epoch then
    raise exception 'photo_denied' using errcode='42501'; end if;
  if v_slot.profile_enrollment is distinct from v_epoch then
    -- Rebind a retired profile PK, never inherit an old pointer, revision, or opt-in.
    if p_kind<>'profile' or v_epoch is null or v_slot.active_object_id is not null or v_slot.share_profile
      or exists (select 1 from koko_photo_vnext.objects o where o.family_id=p_family and o.kind='profile'
                 and o.subject_id=p_subject and o.state in ('active','staged')) then
      raise exception 'photo_denied' using errcode='42501'; end if;
    update koko_photo_vnext.slots s set profile_enrollment=v_epoch,revision=gen_random_uuid()
      where s.family_id=p_family and s.kind=p_kind and s.subject_id=p_subject
      returning s.revision into strict v_slot.revision;
  end if;
  return v_slot.revision;
end
$fn$;
revoke all on function koko_photo_vnext.open_empty_slot(uuid,uuid,text,uuid) from public,anon,authenticated,service_role;

-- Opaque file ID is server-side only; no physical object path and no client grants.
-- No slots are created in this read. Private profile and absent/denied return no rows.
create function koko_photo_vnext.read_state(p_actor uuid,p_family uuid,p_kind text,p_subject uuid)
returns table (revision uuid,file_id uuid,editable boolean,shared boolean)
language plpgsql stable security definer set search_path=pg_catalog as $fn$
begin
  return query select s.revision,s.active_object_id,q.editable,s.share_profile
  from koko_photo_vnext.current_scope(p_actor,p_family,p_kind,p_subject) q
  join koko_photo_vnext.slots s on s.family_id=p_family and s.kind=p_kind and s.subject_id=p_subject
    and s.profile_enrollment is not distinct from q.enrollment and s.calendar_created_at is not distinct from q.calendar_epoch
  left join koko_photo_vnext.objects o on o.id=s.active_object_id and o.family_id=s.family_id
    and o.kind=s.kind and o.subject_id=s.subject_id
  where (s.kind='cover' or q.editable or s.share_profile) and
    (s.active_object_id is null or o.state='active');
end
$fn$;
revoke all on function koko_photo_vnext.read_state(uuid,uuid,text,uuid) from public,anon,authenticated,service_role;

-- A concrete write example exposed only internally: share is opt-in, guarded by live role,
-- matching subject enrollment and expected revision under row locks.
create function koko_photo_vnext.set_profile_share(p_actor uuid,p_family uuid,p_subject uuid,p_expected uuid,p_share boolean)
returns uuid language plpgsql volatile security definer set search_path=pg_catalog as $fn$
declare v_slot koko_photo_vnext.slots%rowtype; v_revision uuid;
begin
  v_slot:=koko_photo_vnext.lock_current_slot(p_actor,p_family,'profile',p_subject,p_expected);
  if p_share is null then raise exception 'photo_denied' using errcode='42501'; end if;
  if p_share and v_slot.active_object_id is null then raise exception 'photo_not_active' using errcode='22023'; end if;
  if v_slot.share_profile=p_share then return v_slot.revision; end if;
  update koko_photo_vnext.slots s set share_profile=p_share,revision=gen_random_uuid()
  where s.family_id=v_slot.family_id and s.kind=v_slot.kind and s.subject_id=v_slot.subject_id
  returning s.revision into strict v_revision;
  return v_revision;
end
$fn$;
revoke all on function koko_photo_vnext.set_profile_share(uuid,uuid,uuid,uuid,boolean) from public,anon,authenticated,service_role;

-- Logical access retirement only. No Storage operation, queue acknowledgement, or physical-completion authority.
create function koko_photo_vnext.retire_active(p_actor uuid,p_family uuid,p_kind text,p_subject uuid,p_expected uuid)
returns uuid language plpgsql volatile security definer set search_path=pg_catalog as $fn$
declare v_slot koko_photo_vnext.slots%rowtype; v_revision uuid;
begin
  v_slot:=koko_photo_vnext.lock_current_slot(p_actor,p_family,p_kind,p_subject,p_expected);
  if v_slot.active_object_id is null then return v_slot.revision; end if;
  update koko_photo_vnext.objects o set state='retired',retired_at=clock_timestamp()
  where o.id=v_slot.active_object_id and o.family_id=v_slot.family_id and o.kind=v_slot.kind
    and o.subject_id=v_slot.subject_id and o.state='active';
  if not found then raise exception 'photo_state_conflict' using errcode='40001'; end if;
  update koko_photo_vnext.slots s set active_object_id=null,share_profile=false,revision=gen_random_uuid()
  where s.family_id=v_slot.family_id and s.kind=v_slot.kind and s.subject_id=v_slot.subject_id
  returning s.revision into strict v_revision;
  return v_revision;
end
$fn$;
revoke all on function koko_photo_vnext.retire_active(uuid,uuid,text,uuid,uuid) from public,anon,authenticated,service_role;

grant execute on function koko_photo_vnext.open_empty_slot(uuid,uuid,text,uuid) to service_role;
grant execute on function koko_photo_vnext.read_state(uuid,uuid,text,uuid) to service_role;
grant execute on function koko_photo_vnext.set_profile_share(uuid,uuid,uuid,uuid,boolean) to service_role;
grant execute on function koko_photo_vnext.retire_active(uuid,uuid,text,uuid,uuid) to service_role;

-- Void/missing/hide/changed all collapse to one false result. Only after fully obtaining
-- private Storage bytes/metadata, the authenticated photo route can perform this fresh read
-- before emitting any bytes or validator. This is a current-state check, not session expiry
-- validation, a continuous change log, a Storage assertion or an authorization handoff.
create function koko_photo_vnext.confirm_visible_photo(
  p_actor uuid,p_family uuid,p_kind text,p_subject uuid,
  p_expected_revision uuid,p_expected_object uuid,p_expected_edit boolean,p_expected_share boolean)
returns boolean
language plpgsql stable security definer set search_path=pg_catalog as $fn$
declare v_ok boolean;
begin
  if p_actor is null or p_family is null or p_subject is null
     or p_kind is null or p_kind not in ('cover','profile')
     or p_expected_revision is null or p_expected_object is null
     or p_expected_edit is null or p_expected_share is null
     or (p_kind='cover' and p_expected_share) then
    return false;
  end if;
  select count(*)=1 and coalesce(bool_and(
     v.revision is not distinct from p_expected_revision
     and v.file_id is not distinct from p_expected_object
     and v.editable is not distinct from p_expected_edit
     and v.shared is not distinct from p_expected_share),false)
    into v_ok
    from koko_photo_vnext.read_state(p_actor,p_family,p_kind,p_subject) v;
  return coalesce(v_ok,false);
end
$fn$;
revoke all on function koko_photo_vnext.confirm_visible_photo(uuid,uuid,text,uuid,uuid,uuid,boolean,boolean)
  from public,anon,authenticated,service_role;
grant execute on function koko_photo_vnext.confirm_visible_photo(uuid,uuid,text,uuid,uuid,uuid,boolean,boolean)
  to service_role;

create table koko_photo_vnext.storage_enrollment (
  singleton boolean primary key default true check (singleton),
  id uuid not null unique default gen_random_uuid(),
  bucket_created_at timestamptz not null
);
alter table koko_photo_vnext.storage_enrollment enable row level security;
revoke all on koko_photo_vnext.storage_enrollment from public, anon, authenticated, service_role;

alter table koko_photo_vnext.objects
  add column actor_id uuid,
  add column session_id uuid,
  add column expected_revision uuid,
  add column storage_enrollment_id uuid,
  add column byte_count integer check (byte_count between 1 and 81920),
  add column content_sha256 text check (content_sha256 ~ '^[0-9a-f]{64}$');
create unique index only_one_staged_photo_per_slot
  on koko_photo_vnext.objects(family_id, kind, subject_id) where state='staged';
create index photo_reservation_actor_time on koko_photo_vnext.objects(actor_id, reserved_at);

create function koko_photo_vnext.session_active(p_actor uuid, p_session uuid)
returns boolean language sql stable security definer set search_path=pg_catalog as $photo$
  select exists (select 1 from auth.sessions s where s.id=p_session and s.user_id=p_actor
    and (s.not_after is null or s.not_after > statement_timestamp()));
$photo$;

create function koko_photo_vnext.storage_id(p_bucket_created_at timestamptz)
returns uuid language sql stable security definer set search_path=pg_catalog as $photo$
  select e.id from koko_photo_vnext.storage_enrollment e
  join storage.buckets b on b.id='koko-photos-v1' and b.created_at=e.bucket_created_at
  -- Storage JSON serializes timestamps to milliseconds; the enrollment join remains exact.
  where e.singleton and date_trunc('milliseconds', e.bucket_created_at)=date_trunc('milliseconds', p_bucket_created_at)
    and b.type::text='STANDARD' and b.public is false and b.versioning_status::text='DISABLED'
    and b.file_size_limit=81920 and b.allowed_mime_types=array['image/jpeg']::text[]
    and exists (
      select 1 from pg_policy p join pg_class c on c.oid=p.polrelid
      where p.polrelid='storage.objects'::regclass and c.relrowsecurity
        and p.polname='koko_photos_server_only' and not p.polpermissive and p.polcmd='*'
        and p.polroles @> array['anon'::regrole::oid,'authenticated'::regrole::oid]
        and pg_get_expr(p.polqual,p.polrelid) = '(bucket_id <> ''koko-photos-v1''::text)'
        and pg_get_expr(p.polwithcheck,p.polrelid) = '(bucket_id <> ''koko-photos-v1''::text)'
    );
$photo$;

create function koko_photo_vnext.object_proof(p_object uuid,p_enrollment uuid)
returns table(byte_count integer, content_sha256 text)
language sql stable security definer set search_path=pg_catalog as $photo$
  select o.byte_count,o.content_sha256 from koko_photo_vnext.objects o
  join koko_photo_vnext.storage_enrollment e on e.singleton and e.id=o.storage_enrollment_id
  where o.id=p_object and o.state='active' and e.id=p_enrollment;
$photo$;

create function koko_photo_vnext.first_edit_revision(p_actor uuid, p_session uuid, p_family uuid, p_kind text, p_subject uuid)
returns text language sql stable security definer set search_path=pg_catalog as $photo$
  select coalesce(s.revision::text, 'new')
    from koko_photo_vnext.current_scope(p_actor,p_family,p_kind,p_subject) e
    left join lateral koko_photo_vnext.read_state(p_actor,p_family,p_kind,p_subject) s on true
   where e.editable and s.file_id is null and koko_photo_vnext.session_active(p_actor,p_session);
$photo$;

create function koko_photo_vnext.reserve_upload(
  p_actor uuid,p_session uuid,p_family uuid,p_kind text,p_subject uuid,p_expected uuid,
  p_enrollment uuid,p_bytes integer,p_digest text)
returns uuid language plpgsql volatile security definer set search_path=pg_catalog as $photo$
declare v_revision uuid; v_id uuid;
begin
  perform koko_photo_vnext.lock_editor(p_actor,p_family,p_kind,p_subject);
  if not koko_photo_vnext.session_active(p_actor,p_session) or not exists (
    select 1 from koko_photo_vnext.storage_enrollment where singleton and id=p_enrollment for share
  ) then raise exception 'photo_denied' using errcode='42501'; end if;
  if p_bytes is null or p_bytes not between 1 and 81920 or p_digest is null or p_digest !~ '^[0-9a-f]{64}$'
  then raise exception 'invalid_photo' using errcode='22023'; end if;

  if p_expected is null then
    -- Initial upload never overwrites a photo that appeared after the editor was opened.
    v_revision := koko_photo_vnext.open_empty_slot(p_actor,p_family,p_kind,p_subject);
    if exists (select 1 from koko_photo_vnext.slots where family_id=p_family and kind=p_kind
      and subject_id=p_subject and active_object_id is not null)
    then raise exception 'photo_revision_conflict' using errcode='40001'; end if;
  else
    v_revision := (koko_photo_vnext.lock_current_slot(p_actor,p_family,p_kind,p_subject,p_expected)).revision;
  end if;

  -- Serialize the per-user budget across slots. A timed-out reservation stays tracked.
  perform pg_advisory_xact_lock(hashtextextended(p_actor::text,20261220));
  if (select count(*) from koko_photo_vnext.objects where actor_id=p_actor
      and reserved_at >= statement_timestamp()-interval '1 hour') >= 12
  then raise exception 'photo_upload_limit' using errcode='54000'; end if;
  update koko_photo_vnext.objects set state='retired',retired_at=clock_timestamp()
    where family_id=p_family and kind=p_kind and subject_id=p_subject
      and state='staged' and reserved_at < statement_timestamp()-interval '2 minutes';
  insert into koko_photo_vnext.objects(family_id,kind,subject_id,state,actor_id,session_id,
    expected_revision,storage_enrollment_id,byte_count,content_sha256)
  values(p_family,p_kind,p_subject,'staged',p_actor,p_session,v_revision,p_enrollment,p_bytes,p_digest)
  returning id into strict v_id;
  return v_id;
end
$photo$;

create function koko_photo_vnext.commit_upload(
  p_actor uuid,p_session uuid,p_family uuid,p_kind text,p_subject uuid,p_object uuid,
  p_enrollment uuid,p_observed_bytes integer,p_observed_digest text)
returns uuid language plpgsql volatile security definer set search_path=pg_catalog as $photo$
declare v_slot koko_photo_vnext.slots%rowtype; v_object koko_photo_vnext.objects%rowtype; v_revision uuid;
begin
  perform koko_photo_vnext.lock_editor(p_actor,p_family,p_kind,p_subject);
  if not koko_photo_vnext.session_active(p_actor,p_session) or not exists (
    select 1 from koko_photo_vnext.storage_enrollment where singleton and id=p_enrollment for share
  ) then raise exception 'photo_denied' using errcode='42501'; end if;
  select * into v_object from koko_photo_vnext.objects where id=p_object and family_id=p_family
    and kind=p_kind and subject_id=p_subject and actor_id=p_actor and session_id=p_session
    and storage_enrollment_id=p_enrollment and state='staged'
    and reserved_at >= statement_timestamp()-interval '2 minutes';
  if not found or p_observed_bytes is distinct from v_object.byte_count
    or p_observed_digest is distinct from v_object.content_sha256 then
    raise exception 'photo_readback_unverified' using errcode='40001';
  end if;
  v_slot:=koko_photo_vnext.lock_current_slot(p_actor,p_family,p_kind,p_subject,v_object.expected_revision);
  update koko_photo_vnext.objects set state='retired',retired_at=clock_timestamp()
    where id=v_slot.active_object_id and state='active';
  update koko_photo_vnext.objects set state='active' where id=p_object and state='staged';
  if not found then raise exception 'photo_revision_conflict' using errcode='40001'; end if;
  update koko_photo_vnext.slots set active_object_id=p_object,revision=gen_random_uuid()
    where family_id=p_family and kind=p_kind and subject_id=p_subject returning revision into strict v_revision;
  return v_revision;
end
$photo$;

-- Browser callers never get a raw photo RPC. These invoker functions are only
-- the server's PostgREST adapter for functions in the private schema.
create function public.photo_v3_read(p_actor uuid,p_session uuid,p_family uuid,p_kind text,p_subject uuid)
returns table(revision uuid,file_id uuid,editable boolean,shared boolean)
language sql stable security invoker set search_path=pg_catalog as $photo$
  select s.* from koko_photo_vnext.read_state(p_actor,p_family,p_kind,p_subject) s
  where koko_photo_vnext.session_active(p_actor,p_session);
$photo$;

create function public.photo_v3_confirm(p_actor uuid,p_session uuid,p_family uuid,p_kind text,p_subject uuid,
  p_revision uuid,p_file uuid,p_editable boolean,p_shared boolean)
returns boolean language sql stable security invoker set search_path=pg_catalog as $photo$
  select koko_photo_vnext.session_active(p_actor,p_session)
    and koko_photo_vnext.confirm_visible_photo(p_actor,p_family,p_kind,p_subject,p_revision,p_file,p_editable,p_shared);
$photo$;

create function public.photo_v3_object_proof(p_object uuid,p_enrollment uuid)
returns table(byte_count integer, content_sha256 text)
language sql stable security invoker set search_path=pg_catalog as $photo$
  select * from koko_photo_vnext.object_proof(p_object,p_enrollment);
$photo$;

create function public.photo_v3_first_edit(p_actor uuid,p_session uuid,p_family uuid,p_kind text,p_subject uuid)
returns text language sql stable security invoker set search_path=pg_catalog as $photo$
  select koko_photo_vnext.first_edit_revision(p_actor,p_session,p_family,p_kind,p_subject);
$photo$;

create function public.photo_v3_storage_id(p_bucket_created_at timestamptz)
returns uuid language sql stable security invoker set search_path=pg_catalog as $photo$
  select koko_photo_vnext.storage_id(p_bucket_created_at);
$photo$;

create function public.photo_v3_reserve(p_actor uuid,p_session uuid,p_family uuid,p_kind text,p_subject uuid,
  p_expected uuid,p_enrollment uuid,p_bytes integer,p_digest text)
returns uuid language sql volatile security invoker set search_path=pg_catalog as $photo$
  select koko_photo_vnext.reserve_upload(p_actor,p_session,p_family,p_kind,p_subject,p_expected,p_enrollment,p_bytes,p_digest);
$photo$;

create function public.photo_v3_commit(p_actor uuid,p_session uuid,p_family uuid,p_kind text,p_subject uuid,
  p_object uuid,p_enrollment uuid,p_observed_bytes integer,p_observed_digest text)
returns uuid language sql volatile security invoker set search_path=pg_catalog as $photo$
  select koko_photo_vnext.commit_upload(p_actor,p_session,p_family,p_kind,p_subject,p_object,p_enrollment,p_observed_bytes,p_observed_digest);
$photo$;

create function public.photo_v3_share(p_actor uuid,p_session uuid,p_family uuid,p_subject uuid,p_expected uuid,p_share boolean)
returns uuid language plpgsql volatile security invoker set search_path=pg_catalog as $photo$
begin
  if not koko_photo_vnext.session_active(p_actor,p_session) then return null; end if;
  return koko_photo_vnext.set_profile_share(p_actor,p_family,p_subject,p_expected,p_share);
end
$photo$;

create function public.photo_v3_retire(p_actor uuid,p_session uuid,p_family uuid,p_kind text,p_subject uuid,p_expected uuid)
returns uuid language plpgsql volatile security invoker set search_path=pg_catalog as $photo$
begin
  if not koko_photo_vnext.session_active(p_actor,p_session) then return null; end if;
  return koko_photo_vnext.retire_active(p_actor,p_family,p_kind,p_subject,p_expected);
end
$photo$;

revoke all on function
  koko_photo_vnext.session_active(uuid,uuid), koko_photo_vnext.storage_id(timestamptz),
  koko_photo_vnext.object_proof(uuid,uuid), public.photo_v3_object_proof(uuid,uuid),
  koko_photo_vnext.first_edit_revision(uuid,uuid,uuid,text,uuid),
  koko_photo_vnext.reserve_upload(uuid,uuid,uuid,text,uuid,uuid,uuid,integer,text),
  koko_photo_vnext.commit_upload(uuid,uuid,uuid,text,uuid,uuid,uuid,integer,text),
  public.photo_v3_read(uuid,uuid,uuid,text,uuid), public.photo_v3_confirm(uuid,uuid,uuid,text,uuid,uuid,uuid,boolean,boolean),
  public.photo_v3_first_edit(uuid,uuid,uuid,text,uuid), public.photo_v3_storage_id(timestamptz),
  public.photo_v3_reserve(uuid,uuid,uuid,text,uuid,uuid,uuid,integer,text), public.photo_v3_commit(uuid,uuid,uuid,text,uuid,uuid,uuid,integer,text),
  public.photo_v3_share(uuid,uuid,uuid,uuid,uuid,boolean), public.photo_v3_retire(uuid,uuid,uuid,text,uuid,uuid)
from public, anon, authenticated, service_role;

grant execute on function
  koko_photo_vnext.session_active(uuid,uuid), koko_photo_vnext.storage_id(timestamptz),
  koko_photo_vnext.object_proof(uuid,uuid), public.photo_v3_object_proof(uuid,uuid),
  koko_photo_vnext.first_edit_revision(uuid,uuid,uuid,text,uuid),
  koko_photo_vnext.reserve_upload(uuid,uuid,uuid,text,uuid,uuid,uuid,integer,text),
  koko_photo_vnext.commit_upload(uuid,uuid,uuid,text,uuid,uuid,uuid,integer,text),
  public.photo_v3_read(uuid,uuid,uuid,text,uuid), public.photo_v3_confirm(uuid,uuid,uuid,text,uuid,uuid,uuid,boolean,boolean),
  public.photo_v3_first_edit(uuid,uuid,uuid,text,uuid), public.photo_v3_storage_id(timestamptz),
  public.photo_v3_reserve(uuid,uuid,uuid,text,uuid,uuid,uuid,integer,text), public.photo_v3_commit(uuid,uuid,uuid,text,uuid,uuid,uuid,integer,text),
  public.photo_v3_share(uuid,uuid,uuid,uuid,uuid,boolean), public.photo_v3_retire(uuid,uuid,uuid,text,uuid,uuid)
to service_role;

-- Calendar deletion or reassignment also clears its photo slot. Object records remain
-- available for verified cleanup, with their original bucket enrollment.
create function koko_photo_vnext.follow_calendar_scope()
returns trigger language plpgsql volatile security definer set search_path=pg_catalog as $photo$
begin
  if tg_op='UPDATE' and new.id is not distinct from old.id
    and new.family_id is not distinct from old.family_id
    and new.created_at is not distinct from old.created_at then return null; end if;
  update koko_photo_vnext.slots set active_object_id=null,revision=gen_random_uuid()
    where family_id=old.family_id and kind='cover' and subject_id=old.id and calendar_created_at=old.created_at;
  if found then
    update koko_photo_vnext.objects set state='retired',retired_at=greatest(clock_timestamp(),reserved_at)
      where family_id=old.family_id and kind='cover' and subject_id=old.id and state in ('staged','active');
  end if;
  return null;
end
$photo$;
revoke all on function koko_photo_vnext.follow_calendar_scope() from public,anon,authenticated,service_role;

-- Attach triggers at the end of the bounded transaction to minimize writer lock time.
create trigger koko_photo_vnext_follow_member_scope
after update of id,user_id,family_id or delete on public.family_members
for each row execute function koko_photo_vnext.follow_member_scope();
create trigger koko_photo_vnext_follow_calendar_scope
after update of id,family_id,created_at or delete on public.calendars
for each row execute function koko_photo_vnext.follow_calendar_scope();
