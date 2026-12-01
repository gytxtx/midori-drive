import { S3Client } from './backends/s3/client';
import { metadataValue, type ObjectMeta, type StorageBackend, WRITE_ID_METADATA } from './backends/types';
import { driveState } from './drive-state';
import type { ResolvedMount } from './mounts';
import type { Env } from './types';

export const PRIVATE_VERSIONS_PREFIX = '.versions/';
export const DIRECT_DOWNLOAD_CACHE_CONTROL = 'private, no-store';
export const MEBIBYTE = 1024 ** 2;

const VERSION_KEY = /(?:^|\/)\.versions\/([0-9a-f-]{36})$/;

function r2DownloadClient(env: Env): S3Client | null {
  if (!env.R2_PRIVATE_DOWNLOAD_SIGNING) return null;
  const { endpoint, bucket, accessKeyId, secretAccessKey } = JSON.parse(env.R2_PRIVATE_DOWNLOAD_SIGNING) as Record<string, unknown>;
  if (
    typeof endpoint !== 'string' ||
    !/^https:\/\/[0-9a-f]{32}(?:\.(?:eu|fedramp))?\.r2\.cloudflarestorage\.com\/?$/.test(endpoint) ||
    typeof bucket !== 'string' ||
    !bucket ||
    typeof accessKeyId !== 'string' ||
    !accessKeyId ||
    typeof secretAccessKey !== 'string' ||
    !secretAccessKey
  )
    return null;
  return new S3Client({ endpoint, bucket, region: 'auto', addressingMode: 'path', credentials: { accessKeyId, secretAccessKey } });
}

export function privateDownloadUrl(env: Env, mount: ResolvedMount, backend: StorageBackend, shareExpiresAt?: number) {
  return async (head: ObjectMeta, disposition: string): Promise<string | null> => {
    const writeId = VERSION_KEY.exec(head.key)?.[1];
    if (
      !writeId ||
      metadataValue(head, WRITE_ID_METADATA) !== writeId ||
      head.contentDisposition !== disposition ||
      head.cacheControl !== DIRECT_DOWNLOAD_CACHE_CONTROL
    )
      return null;

    try {
      const settings = await driveState(env).getDownloadSettings();
      const enabled = shareExpiresAt === undefined ? settings.privateDirect : settings.shareDirect;
      if (!enabled || head.size < settings.minimumMiB * MEBIBYTE) return null;

      let signer: Pick<StorageBackend, 'presignDownload'> = backend;
      if (mount.kind === 'r2') {
        if (mount.config.binding !== 'PRIVATE_BUCKET') return null;
        const client = r2DownloadClient(env);
        if (!client) return null;
        // Check that the credential and bucket resolve to the same upload as the native binding.
        const remote = (await client.headObject(head.key))?.headers;
        if (
          remote?.get(`x-amz-meta-${WRITE_ID_METADATA.toLowerCase()}`) !== writeId ||
          remote.get('etag') !== head.etag ||
          remote.get('content-length') !== String(head.size) ||
          remote.get('content-disposition') !== disposition ||
          remote.get('cache-control') !== DIRECT_DOWNLOAD_CACHE_CONTROL
        )
          return null;
        signer = client;
      }

      const now = new Date();
      const seconds = downloadExpiry(now, settings.expirySeconds, shareExpiresAt);
      return seconds > 0 && signer.presignDownload ? await signer.presignDownload(head.key, seconds, now) : null;
    } catch {
      // Missing or unavailable signing configuration leaves the authenticated stream usable.
      return null;
    }
  };
}

function downloadExpiry(now: Date, expirySeconds: number, shareExpiresAt?: number): number {
  if (shareExpiresAt === undefined) return expirySeconds;
  return Math.min(expirySeconds, Math.floor(shareExpiresAt / 1000) - Math.floor(now.getTime() / 1000));
}
