import { R2Backend } from './r2';
import type { StorageBackend } from './types';

export type { BackendCapability, ListOptions, ListPage, ObjectBody, ObjectMeta, PutOptions, StorageBackend, UploadedPart } from './types';
export { metadataValue, PUBLISH_ID_METADATA, WRITE_ID_METADATA } from './types';

export function r2Backend(bucket: R2Bucket): StorageBackend {
  return new R2Backend(bucket);
}
