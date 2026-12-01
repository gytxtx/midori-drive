import { createRequire } from 'node:module';
import { readWranglerCompatibilityDate } from './wrangler-config';

/**
 * Shared Miniflare setup for integration tests.
 *
 * Every harness owns one Miniflare instance and disposes it in `afterAll`, so
 * test files never share storage or Durable Object state.
 */

const require = createRequire(import.meta.url);
const wranglerRequire = createRequire(require.resolve('wrangler/package.json'));
const { Miniflare, convertV4MiniflareOptions } = wranglerRequire('miniflare') as {
  Miniflare: new (options: unknown) => MiniflareInstance;
  convertV4MiniflareOptions: (options: unknown) => unknown;
};

export interface MiniflareDurableObject {
  className: string;
  useSQLite?: boolean;
}

export interface MiniflareWorkerOptions {
  name: string;
  /** Bundled ESM module source. */
  script: string;
  compatibilityDate?: string;
  bindings?: Record<string, unknown>;
  outboundService?: (request: Request) => Promise<Response>;
  kvNamespaces?: string[];
  r2Buckets?: string[];
  durableObjects?: Record<string, MiniflareDurableObject>;
}

export interface MiniflareInstance {
  dispatchFetch(input: string, init?: RequestInit): Promise<Response>;
  getR2Bucket(name: string): Promise<R2Bucket>;
  getKVNamespace(name: string): Promise<KVNamespace>;
  dispose(): Promise<void>;
}

/** Read from `wrangler.jsonc` so tests never drift from the deployed runtime date. */
export const DEFAULT_COMPATIBILITY_DATE = readWranglerCompatibilityDate();

export function createMiniflare(worker: MiniflareWorkerOptions): MiniflareInstance {
  return new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: worker.name,
          compatibilityDate: worker.compatibilityDate ?? DEFAULT_COMPATIBILITY_DATE,
          modules: true,
          script: worker.script,
          ...(worker.bindings ? { bindings: worker.bindings } : {}),
          ...(worker.outboundService ? { outboundService: worker.outboundService } : {}),
          ...(worker.kvNamespaces ? { kvNamespaces: worker.kvNamespaces } : {}),
          ...(worker.r2Buckets ? { r2Buckets: worker.r2Buckets } : {}),
          ...(worker.durableObjects ? { durableObjects: worker.durableObjects } : {}),
        },
      ],
    }),
  );
}
