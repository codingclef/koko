// KoKo photo safety staging, intentionally disabled until the managed completion observer is verified.
export const PHOTO_RELEASE_READY = false;
export const PHOTO_BUCKET_ID = 'koko-photos-v1';
export const MAX_PRIVATE_PHOTO_BYTES = 81920;

// Some Storage API releases omit type. The DB enrollment check independently
// requires an authoritative STANDARD bucket and matches its creation time.
export function isVerifiedPrivatePhotoBucket(bucket) {
  if (!bucket || typeof bucket !== 'object' || bucket.id !== PHOTO_BUCKET_ID ||
      bucket.public !== false || (bucket.type !== undefined && bucket.type !== 'STANDARD') ||
      bucket.file_size_limit !== MAX_PRIVATE_PHOTO_BYTES ||
      !Array.isArray(bucket.allowed_mime_types) || bucket.allowed_mime_types.length !== 1 ||
      bucket.allowed_mime_types[0] !== 'image/jpeg') return false;
  const candidates = ['versioning_status', 'versioningStatus', 'versioning']
    .filter((key) => Object.prototype.hasOwnProperty.call(bucket, key))
    .map((key) => bucket[key]);
  // Do not infer DISABLED from a missing field, a boolean, or contradictory aliases.
  return candidates.length > 0 && candidates.every((status) => status === 'DISABLED');
}
