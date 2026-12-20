-- Run separately before activation using the role that can manage Storage policies.
-- Only the server accesses photo metadata or Storage. Existing permissive Storage policies
-- must not grant access to this bucket. The Storage API creates the bucket separately.
create policy koko_photos_server_only
  on storage.objects as restrictive for all to anon, authenticated
  using (bucket_id <> 'koko-photos-v1') with check (bucket_id <> 'koko-photos-v1');
