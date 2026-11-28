import { R2Backend } from './r2';
import type { StorageBackend } from './types';

export type { BackendCapability, ListOptions, ListPage, ObjectBody, ObjectMeta, PutOptions, StorageBackend, UploadedPart } from './types';
export { PUBLISH_ID_METADATA, WRITE_ID_METADATA, metadataValue } from './types';

export function r2Backend(bucket: R2Bucket): StorageBackend {
  return new R2Backend(bucket);
}
