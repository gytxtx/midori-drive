export interface RateLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
  BUCKET: R2Bucket;
  AUTH: KVNamespace;
  ASSETS: Fetcher;
  LIMITER: DurableObjectNamespace;
  RL_LIST: RateLimitBinding;
  RL_DOWNLOAD: RateLimitBinding;
  RL_RANGE: RateLimitBinding;
  RL_UPLOAD: RateLimitBinding;
  RL_LOGIN: RateLimitBinding;
  SITE_NAME: string;
  BUCKET_PREFIX: string;
  ALLOWED_ORIGINS: string;
  ADMIN_USERNAME: string;
  ADMIN_PASSWORD_HASH: string;
  SESSION_SECRET: string;
}
