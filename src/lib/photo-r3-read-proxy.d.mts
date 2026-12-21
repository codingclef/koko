type BoundQuery = (
  sql: string, readonlyArgs: readonly (string | boolean)[]
) => Promise<unknown>;
type Scope = readonly [actor: string, family: string, kind: 'cover' | 'profile', subject: string];
type Snap = Readonly<{ revision: string; file: string; edit: boolean; share: boolean }>;
type PrivateQueries = {
  readState(scope: Scope): Promise<unknown>;
  confirmState(scope: Scope,expected: Snap): Promise<unknown>;
};
export function bindPrivateR3Queries(query: BoundQuery): PrivateQueries;
export type PrivatePhotoReadBinding = PrivateQueries & {
  getPrivateBucketEnrollment(): Promise<string | null>;
  inspectPhoto(objectId: string, enrollment: string): Promise<{ mime: string; byteCount: number } | null>;
  readPhotoBytes(objectId: string, enrollment: string): Promise<Blob | null>;
};
export type Actor = { id: string; familyId: string | null; appRole: 'member' | 'admin' | null } | null;
export const PHOTO_PRIVATE_HEADERS: Record<string, string>;
export function photoReadNotFound(): Response;
export function serveR3PhotoRead<T extends Request>(
  req: T,
  binding: PrivatePhotoReadBinding | null,
  authorize: (req: T) => Promise<Actor>
): Promise<Response>;
