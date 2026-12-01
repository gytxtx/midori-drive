/**
 * Provider-neutral object storage contract.
 *
 * The rest of the Worker owns paths, keys and revisions; a backend only moves
 * objects. Keep this surface close to the subset of `R2Bucket` the app uses so
 * existing invariants (path identity, `.versions` avoidance, DO serialization)
 * stay in application code.
 */
export type BackendCapability = 'multipart' | 'listWithMetadata' | 'serverSideCopy' | 'batchDelete';

/** A single object observation. `revision` is the app-level identity token. */
export interface ObjectMeta {
  key: string;
  size: number;
  /**
   * Provider-scoped write identity: R2 `version`, S3 write-id metadata with
   * unquoted ETag fallback. Only `head`/`put`-style observations are safe to
   * bind as a version: a listing cannot see S3 write-id metadata, and ETags can
   * differ between HEAD and LIST for multipart or encrypted objects.
   */
  revision: string;
  /** HTTP entity tag as returned by the provider (R2 keeps its quotes). */
  etag: string;
  contentType: string | null;
  contentDisposition?: string;
  cacheControl?: string;
  uploaded: Date;
  /** Custom metadata with lower-cased keys. */
  customMetadata: Record<string, string>;
}

export interface ObjectBody {
  meta: ObjectMeta;
  body: ReadableStream;
}

export interface PutOptions {
  contentType?: string;
  contentDisposition?: string;
  cacheControl?: string;
  customMetadata?: Record<string, string>;
}

export interface ListOptions {
  prefix: string;
  delimiter?: string;
  cursor?: string;
  limit: number;
}

export interface ListPage {
  /**
   * Objects observed through a listing. Providers that cannot expose custom
   * metadata here (S3 ListObjectsV2) return an ETag-based revision, which may
   * differ from `head()` and must not be persisted as a file version.
   */
  objects: ObjectMeta[];
  /** `CommonPrefixes` / `delimitedPrefixes`, already absolute keys. */
  prefixes: string[];
  /** Continuation token, or null when the listing is complete. */
  cursor: string | null;
}

export interface UploadedPart {
  partNumber: number;
  etag: string;
}

export interface StorageBackend {
  readonly capabilities: ReadonlySet<BackendCapability>;

  head(key: string): Promise<ObjectMeta | null>;
  get(key: string, range?: { offset: number; length: number }): Promise<ObjectBody | null>;
  presignDownload?(key: string, expirySeconds: number, now: Date): Promise<string | null>;
  put(key: string, body: ReadableStream | Uint8Array, options?: PutOptions): Promise<ObjectMeta>;
  delete(keys: string | string[]): Promise<void>;
  list(options: ListOptions): Promise<ListPage>;

  createMultipart(key: string, options?: PutOptions): Promise<string>;
  /** Providers that cannot upload a `ReadableStream` may buffer it internally. */
  uploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    body: ReadableStream | ArrayBuffer,
    contentLength?: number,
  ): Promise<UploadedPart>;
  completeMultipart(key: string, uploadId: string, parts: UploadedPart[]): Promise<ObjectMeta>;
  abortMultipart(key: string, uploadId: string): Promise<void>;

  /** Only present when `serverSideCopy` is advertised. */
  copy?(sourceKey: string, destinationKey: string, options?: PutOptions): Promise<ObjectMeta>;
}

/** Written on every upload so a revision survives providers without version IDs. */
export const WRITE_ID_METADATA = 'midoriUploadId';
/** Written on objects produced by the publish queue. */
export const PUBLISH_ID_METADATA = 'midoriPublishId';

export function metadataValue(meta: ObjectMeta | null | undefined, key: string): string | undefined {
  return meta?.customMetadata[key.toLowerCase()];
}

export function normalizeMetadata(metadata?: Record<string, string>): Record<string, string> {
  const normalized: Record<string, string> = {};
  for (const [key, value] of Object.entries(metadata ?? {})) normalized[key.toLowerCase()] = value;
  return normalized;
}
