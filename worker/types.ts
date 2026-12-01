import type { DriveState } from './drive-state';
import type { PublishQueue } from './publish';

export interface RateLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
  BUCKET?: R2Bucket;
  PRIVATE_BUCKET?: R2Bucket;
  R2_PRIVATE_DOWNLOAD_SIGNING?: string;
  DRIVE_STATE: DurableObjectNamespace<DriveState>;
  PUBLISH_QUEUE: DurableObjectNamespace<PublishQueue>;
  AUTH: KVNamespace;
  ASSETS: Fetcher;
  LIMITER: DurableObjectNamespace;
  RL_LIST: RateLimitBinding;
  RL_DOWNLOAD: RateLimitBinding;
  RL_RANGE: RateLimitBinding;
  RL_UPLOAD: RateLimitBinding;
  RL_LOGIN: RateLimitBinding;
  SITE_NAME: string;
  ALLOWED_ORIGINS: string;
  ADMIN_USERNAME: string;
  ADMIN_PASSWORD_HASH: string;
  SESSION_SECRET: string;
  STORAGE_SECRET: string;
}
