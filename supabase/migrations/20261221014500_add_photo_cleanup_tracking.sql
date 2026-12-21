-- Add verified Storage purge tracking and service_role-only cleanup RPCs.
set local lock_timeout='500ms';
set local statement_timeout='2s';
set local transaction_timeout='3s';

alter table koko_photo_vnext.objects
  add column purged_at timestamptz,
  add constraint objects_purged_only_when_retired check (purged_at is null or state = 'retired');

create index photo_objects_pending_cleanup
  on koko_photo_vnext.objects(retired_at)
  where state = 'retired' and purged_at is null;

create function koko_photo_vnext.list_cleanup_candidates(p_limit integer default 20)
returns table(id uuid, reserved_at timestamptz, retired_at timestamptz, storage_enrollment_id uuid)
language plpgsql volatile security definer set search_path=pg_catalog as $photo$
declare v_limit integer;
begin
  v_limit := least(greatest(coalesce(p_limit, 20), 1), 100);
  -- Retire timed-out staged reservations so they become eligible for cleanup verification.
  update koko_photo_vnext.objects o
     set state = 'retired',
         retired_at = greatest(clock_timestamp(), o.reserved_at)
   where o.state = 'staged'
     and o.reserved_at < statement_timestamp() - interval '2 minutes';

  return query
  select o.id, o.reserved_at, o.retired_at, o.storage_enrollment_id
    from koko_photo_vnext.objects o
   where o.state = 'retired'
     and o.purged_at is null
   order by o.retired_at asc, o.id asc
   limit v_limit;
end
$photo$;

create function koko_photo_vnext.mark_object_purged(p_object uuid)
returns boolean
language plpgsql volatile security definer set search_path=pg_catalog as $photo$
begin
  if p_object is null then return false; end if;
  update koko_photo_vnext.objects o
     set purged_at = clock_timestamp()
   where o.id = p_object
     and o.state = 'retired'
     and o.purged_at is null;
  return found;
end
$photo$;

create function public.photo_v3_cleanup_candidates(p_limit integer default 20)
returns table(id uuid, reserved_at timestamptz, retired_at timestamptz, storage_enrollment_id uuid)
language sql volatile security invoker set search_path=pg_catalog as $photo$
  select * from koko_photo_vnext.list_cleanup_candidates(p_limit);
$photo$;

create function public.photo_v3_mark_purged(p_object uuid)
returns boolean
language sql volatile security invoker set search_path=pg_catalog as $photo$
  select koko_photo_vnext.mark_object_purged(p_object);
$photo$;

revoke all on function
  koko_photo_vnext.list_cleanup_candidates(integer),
  koko_photo_vnext.mark_object_purged(uuid),
  public.photo_v3_cleanup_candidates(integer),
  public.photo_v3_mark_purged(uuid)
from public, anon, authenticated, service_role;

grant execute on function
  koko_photo_vnext.list_cleanup_candidates(integer),
  koko_photo_vnext.mark_object_purged(uuid),
  public.photo_v3_cleanup_candidates(integer),
  public.photo_v3_mark_purged(uuid)
to service_role;
