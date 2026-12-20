-- Synthetic regression for the dormant photo migration in the dedicated DB runner.
begin;
do $$begin
  if current_setting('koko.test_fixture', true) is distinct from 'ephemeral-pglite' then
    raise exception 'private photo assertions require the isolated fixture';
  end if;
  if exists (select 1 from koko_photo_vnext.storage_enrollment) then
    raise exception 'installation enrolled storage';
  end if;
  if has_function_privilege('anon','public.photo_v3_read(uuid,uuid,uuid,text,uuid)','EXECUTE')
    or has_function_privilege('authenticated','public.photo_v3_read(uuid,uuid,uuid,text,uuid)','EXECUTE')
    or not has_function_privilege('service_role','public.photo_v3_read(uuid,uuid,uuid,text,uuid)','EXECUTE') then
    raise exception 'photo RPC grants are not restricted to the server';
  end if;
end$$;

insert into storage.buckets values
 ('koko-photos-v1','2026-12-19 12:00:00.123456Z','STANDARD',false,'DISABLED',81920,array['image/jpeg']);
insert into koko_photo_vnext.storage_enrollment(id,bucket_created_at)
 values ('3b6b8582-bdda-4c18-8a9f-817bca117b32','2026-12-19 12:00:00.123456Z');
insert into storage.objects values ('koko-photos-v1'),('other-bucket');
create policy test_existing_permissive_storage_select on storage.objects for select to authenticated using (true);
set local role authenticated;
do $$begin
  if exists (select 1 from storage.objects where bucket_id='koko-photos-v1') or
     not exists (select 1 from storage.objects where bucket_id='other-bucket') then
    raise exception 'photo bucket restriction must preserve existing policies for other buckets';
  end if;
end$$;
reset role;

set local role service_role;
do $$begin
  if public.photo_v3_storage_id('2026-12-19 12:00:00.123Z') is distinct from '3b6b8582-bdda-4c18-8a9f-817bca117b32'::uuid or
     public.photo_v3_storage_id('2026-12-19 12:00:00.124Z') is not null then
    raise exception 'Storage JSON millisecond timestamp failed to match exactly the enrolled database bucket';
  end if;
end$$;
reset role;
update storage.buckets set versioning_status='SUSPENDED' where id='koko-photos-v1';
set local role service_role;
do $$begin
  if public.photo_v3_storage_id('2026-12-19 12:00:00.123Z') is not null then
    raise exception 'changed bucket policy must fail closed';
  end if;
end$$;
reset role;
update storage.buckets set versioning_status='DISABLED' where id='koko-photos-v1';
drop policy koko_photos_server_only on storage.objects;
set local role service_role;
do $$begin
  if public.photo_v3_storage_id('2026-12-19 12:00:00.123Z') is not null then
    raise exception 'missing restrictive policy must fail closed';
  end if;
end$$;
reset role;
rollback;
