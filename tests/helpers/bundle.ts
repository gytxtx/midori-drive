import { rmSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * Shared esbuild scaffolding for integration tests.
 *
 * `wrangler` already depends on esbuild, so reuse that copy instead of pinning a
 * second version. Bundles are written to a unique temp file so modules with the
 * same source do not collide in Node's module cache.
 */

const require = createRequire(import.meta.url);
const wranglerRequire = createRequire(require.resolve('wrangler/package.json'));
const { build } = wranglerRequire('esbuild') as {
  build: (options: Record<string, unknown>) => Promise<{ outputFiles: Array<{ text: string }> }>;
};

/** Repository root, used as the default resolve directory for bundles. */
export const repoRoot = fileURLToPath(new URL('../..', import.meta.url).href);

export interface BundleOptions {
  /** Modules that the Worker runtime provides (for example `cloudflare:workers`). */
  external?: string[];
  /** esbuild platform. `neutral` matches the Workers runtime. */
  platform?: 'neutral' | 'browser' | 'node';
  /** Directory used to resolve relative imports. Defaults to the repository root. */
  resolveDir?: string;
  /** Name esbuild uses for stdin in error messages. */
  sourcefile?: string;
}

export async function bundleSource(contents: string, options: BundleOptions = {}): Promise<string> {
  const result = await build({
    stdin: {
      contents,
      resolveDir: options.resolveDir ?? repoRoot,
      ...(options.sourcefile ? { sourcefile: options.sourcefile } : {}),
    },
    bundle: true,
    format: 'esm',
    ...(options.platform ? { platform: options.platform } : { platform: 'neutral' }),
    write: false,
    ...(options.external ? { external: options.external } : {}),
  });
  return result.outputFiles[0]!.text;
}

/** Bundles an ESM entry and imports it, returning the module namespace. */
export async function importBundle<T = Record<string, unknown>>(contents: string, options: BundleOptions = {}): Promise<T> {
  const source = await bundleSource(contents, options);
  const directory = await mkdtemp(join(tmpdir(), 'midori-bundle-'));
  temporaryDirectories.push(directory);
  const modulePath = join(directory, 'module.mjs');
  await writeFile(modulePath, source);
  return (await import(pathToFileURL(modulePath).href)) as T;
}

const temporaryDirectories: string[] = [];

process.once('exit', () => {
  for (const directory of temporaryDirectories) {
    try {
      rmSync(directory, { recursive: true, force: true });
    } catch {
      // Temporary files are best-effort cleanup; the OS will reap them eventually.
    }
  }
});
