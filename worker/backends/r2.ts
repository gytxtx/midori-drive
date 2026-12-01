import {
  type BackendCapability,
  type ListOptions,
  type ListPage,
  normalizeMetadata,
  type ObjectBody,
  type ObjectMeta,
  type PutOptions,
  type StorageBackend,
  type UploadedPart,
} from './types';

/** Adapts a native R2 binding. Zero signing, zero egress, no server-side copy. */
export class R2Backend implements StorageBackend {
  readonly capabilities: ReadonlySet<BackendCapability> = new Set<BackendCapability>(['multipart', 'listWithMetadata', 'batchDelete']);

  constructor(private readonly bucket: R2Bucket) {}

  async head(key: string): Promise<ObjectMeta | null> {
    const object = await this.bucket.head(key);
    return object ? objectMeta(object) : null;
  }

  async get(key: string, range?: { offset: number; length: number }): Promise<ObjectBody | null> {
    const object = range ? await this.bucket.get(key, { range }) : await this.bucket.get(key);
    return object ? { meta: objectMeta(object), body: object.body } : null;
  }

  async put(key: string, body: ReadableStream | Uint8Array, options?: PutOptions): Promise<ObjectMeta> {
    const object = await this.bucket.put(key, body, requestOptions(options));
    if (!object) throw new Error('R2 put returned no object');
    return objectMeta(object);
  }

  async delete(keys: string | string[]): Promise<void> {
    await this.bucket.delete(keys);
  }

  async list(options: ListOptions): Promise<ListPage> {
    const page = await this.bucket.list({
      prefix: options.prefix,
      limit: options.limit,
      include: ['httpMetadata'],
      ...(options.delimiter === undefined ? {} : { delimiter: options.delimiter }),
      ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
    });
    return {
      objects: page.objects.map(objectMeta),
      prefixes: [...page.delimitedPrefixes],
      cursor: page.truncated ? (page.cursor ?? null) : null,
    };
  }

  async createMultipart(key: string, options?: PutOptions): Promise<string> {
    const upload = await this.bucket.createMultipartUpload(key, requestOptions(options));
    return upload.uploadId;
  }

  async uploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    body: ReadableStream | ArrayBuffer,
    _contentLength?: number,
  ): Promise<UploadedPart> {
    const part = await this.bucket.resumeMultipartUpload(key, uploadId).uploadPart(partNumber, body);
    return { partNumber: part.partNumber, etag: part.etag };
  }

  async completeMultipart(key: string, uploadId: string, parts: UploadedPart[]): Promise<ObjectMeta> {
    const object = await this.bucket.resumeMultipartUpload(key, uploadId).complete(parts);
    return objectMeta(object);
  }

  async abortMultipart(key: string, uploadId: string): Promise<void> {
    await this.bucket.resumeMultipartUpload(key, uploadId).abort();
  }
}

function requestOptions(options?: PutOptions): R2PutOptions {
  return {
    httpMetadata: {
      contentType: options?.contentType,
      contentDisposition: options?.contentDisposition,
      cacheControl: options?.cacheControl,
    },
    ...(options?.customMetadata ? { customMetadata: options.customMetadata } : {}),
  };
}

function objectMeta(object: R2Object | R2ObjectBody): ObjectMeta {
  const customMetadata = normalizeMetadata(object.customMetadata);
  return {
    key: object.key,
    size: object.size,
    // R2's version id is already write-unique, so revisions stay byte-identical
    // to the values stored by earlier releases.
    revision: object.version ?? customMetadata['midoriuploadid'] ?? object.httpEtag,
    etag: object.httpEtag,
    contentType: object.httpMetadata?.contentType ?? null,
    ...(object.httpMetadata?.contentDisposition && { contentDisposition: object.httpMetadata.contentDisposition }),
    ...(object.httpMetadata?.cacheControl && { cacheControl: object.httpMetadata.cacheControl }),
    uploaded: object.uploaded,
    customMetadata,
  };
}
