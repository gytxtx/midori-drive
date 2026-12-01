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
  WRITE_ID_METADATA,
} from '../types';
import { type PutMetadataOptions, type S3Client, S3Error } from './client';

const WRITE_ID_KEY = WRITE_ID_METADATA.toLowerCase();
const META_PREFIX = 'x-amz-meta-';

function parseDate(value: string | null): Date {
  if (!value) return new Date(0);
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? new Date(0) : date;
}

function parseSize(value: string | null): number {
  if (value === null || !/^\d+$/.test(value)) return 0;
  const size = Number(value);
  return Number.isSafeInteger(size) ? size : 0;
}

function stripEtagQuotes(etag: string): string {
  return etag.length >= 2 && etag.startsWith('"') && etag.endsWith('"') ? etag.slice(1, -1) : etag;
}

function emptyStream(): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.close();
    },
  });
}

function objectMetaFromHeaders(key: string, headers: Headers): ObjectMeta {
  const customMetadata: Record<string, string> = {};
  headers.forEach((value, name) => {
    const lower = name.toLowerCase();
    if (lower.startsWith(META_PREFIX)) customMetadata[lower.slice(META_PREFIX.length)] = value;
  });

  const etag = headers.get('etag') ?? '';
  const contentDisposition = headers.get('content-disposition');
  const cacheControl = headers.get('cache-control');
  return {
    key,
    size: parseSize(headers.get('content-length')),
    // The write id is the app-level revision; list responses cannot carry
    // user metadata, so those pages fall back to the ETag instead. Strip the
    // quotes here so HEAD and list revisions compare equal for the same object.
    revision: customMetadata[WRITE_ID_KEY] ?? stripEtagQuotes(etag),
    etag,
    contentType: headers.get('content-type'),
    ...(contentDisposition && { contentDisposition }),
    ...(cacheControl && { cacheControl }),
    uploaded: parseDate(headers.get('last-modified')),
    customMetadata,
  };
}

/** Adapts an S3-compatible endpoint to the provider-neutral storage contract. */
export class S3Backend implements StorageBackend {
  readonly capabilities: ReadonlySet<BackendCapability> = new Set<BackendCapability>(['multipart', 'serverSideCopy', 'batchDelete']);

  constructor(private readonly client: S3Client) {}

  async head(key: string): Promise<ObjectMeta | null> {
    const response = await this.client.headObject(key);
    return response ? objectMetaFromHeaders(key, response.headers) : null;
  }

  presignDownload(key: string, expirySeconds: number, now: Date): Promise<string | null> {
    return this.client.presignDownload(key, expirySeconds, now);
  }

  async get(key: string, range?: { offset: number; length: number }): Promise<ObjectBody | null> {
    const response = await this.client.getObject(key, range);
    if (!response) return null;
    return {
      meta: objectMetaFromHeaders(key, response.headers),
      body: response.body ?? emptyStream(),
    };
  }

  async put(key: string, body: ReadableStream | Uint8Array, options?: PutOptions): Promise<ObjectMeta> {
    await this.client.putObject(key, body, requestOptions(options));
    // One extra HEAD keeps the returned metadata honest for servers that omit
    // content-type, metadata or the write id from the PUT response.
    const meta = await this.head(key);
    if (!meta) throw new Error(`S3 put for "${key}" completed but the object could not be read back`);
    return meta;
  }

  async delete(keys: string | string[]): Promise<void> {
    if (typeof keys === 'string') {
      await this.client.deleteObject(keys);
      return;
    }
    await this.client.deleteObjects(keys);
  }

  async list(options: ListOptions): Promise<ListPage> {
    const page = await this.client.listObjectsV2({
      prefix: options.prefix,
      ...(options.delimiter === undefined ? {} : { delimiter: options.delimiter }),
      ...(options.cursor === undefined ? {} : { continuationToken: options.cursor }),
      maxKeys: Number.isFinite(options.limit) ? Math.max(0, Math.min(1000, Math.trunc(options.limit))) : 1000,
    });

    return {
      objects: page.objects.map((object): ObjectMeta => {
        const etag = object.etag ?? '';
        return {
          key: object.key,
          size: object.size,
          // ListObjectsV2 never returns user metadata, so an object carrying a
          // write-id has a different revision here than head() reports. Strip
          // ETag quotes to keep both paths in the same token format; callers
          // must not bind this listing revision as a version.
          revision: stripEtagQuotes(etag),
          etag,
          contentType: null,
          uploaded: parseDate(object.lastModified),
          customMetadata: {},
        };
      }),
      prefixes: page.commonPrefixes,
      cursor: page.nextContinuationToken ?? null,
    };
  }

  async createMultipart(key: string, options?: PutOptions): Promise<string> {
    return this.client.createMultipartUpload(key, requestOptions(options));
  }

  async uploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    body: ReadableStream | ArrayBuffer,
    contentLength?: number,
  ): Promise<UploadedPart> {
    const part = await this.client.uploadPart(key, uploadId, partNumber, body, contentLength);
    // S3 part ETags are quoted in headers but must be re-quoted in the
    // CompleteMultipartUpload XML, so normalize to the unquoted form here.
    return { partNumber, etag: stripEtagQuotes(part.etag) };
  }

  async completeMultipart(key: string, uploadId: string, parts: UploadedPart[]): Promise<ObjectMeta> {
    await this.client.completeMultipartUpload(key, uploadId, parts);
    const meta = await this.head(key);
    if (!meta) throw new Error(`S3 multipart upload for "${key}" completed but the object could not be read back`);
    return meta;
  }

  async abortMultipart(key: string, uploadId: string): Promise<void> {
    try {
      await this.client.abortMultipartUpload(key, uploadId);
    } catch (error) {
      if (!(error instanceof S3Error && error.code === 'NoSuchUpload')) throw error;
    }
  }

  async copy(sourceKey: string, destinationKey: string, options?: PutOptions): Promise<ObjectMeta> {
    await this.client.copyObject(sourceKey, destinationKey, requestOptions(options));
    const meta = await this.head(destinationKey);
    if (!meta) throw new Error(`S3 copy to "${destinationKey}" completed but the object could not be read back`);
    return meta;
  }
}

function requestOptions(options?: PutOptions): PutMetadataOptions {
  return {
    ...options,
    customMetadata: normalizeMetadata(options?.customMetadata),
  };
}
