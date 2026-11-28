import type { StorageBackend } from '../types';
import { S3Backend } from './backend';
import { S3Client } from './client';
import type { S3Credentials } from './signing';

export type { S3Credentials } from './signing';

export type S3BackendConfig = {
  /** e.g. https://s3.us-east-1.amazonaws.com or https://<account>.r2.cloudflarestorage.com */
  endpoint: string;
  /** e.g. us-east-1, or `auto` for R2. */
  region: string;
  bucket: string;
  addressingMode: 'path' | 'virtual-host';
  /**
   * Default false: uploads use `x-amz-content-sha256: UNSIGNED-PAYLOAD` and can
   * stream. Set true for providers that reject unsigned payloads; bodies are
   * then buffered to compute their SHA-256.
   */
  signPayload?: boolean;
};

/** Build a `StorageBackend` for any S3-compatible endpoint. */
export function createS3Backend(config: S3BackendConfig, credentials: S3Credentials): StorageBackend {
  const client = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    bucket: config.bucket,
    addressingMode: config.addressingMode,
    ...(config.signPayload === undefined ? {} : { signPayload: config.signPayload }),
    credentials,
  });
  return new S3Backend(client);
}
