import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseJsonc, readWranglerCompatibilityDate } from '../../helpers/wrangler-config';

const WRANGLER_CONFIG = fileURLToPath(new URL('../../../wrangler.jsonc', import.meta.url));

describe('wrangler config', () => {
  it('keeps the Miniflare compatibility date aligned with wrangler.jsonc', () => {
    const raw = readFileSync(WRANGLER_CONFIG, 'utf8');
    const declared = /"compatibility_date"\s*:\s*"([^"]+)"/.exec(raw)?.[1];
    expect(declared).toBeTruthy();
    expect(readWranglerCompatibilityDate()).toBe(declared);
  });

  it('parses comments and trailing commas without touching string contents', () => {
    const source = `{
      // Line comments may contain a comma,
      "ALLOWED_ORIGINS": "https://example.com,https://example.org",
      /* Block comments may contain } and " too. */
      "nested": [1, 2,],
    }`;

    expect(parseJsonc(source)).toEqual({
      ALLOWED_ORIGINS: 'https://example.com,https://example.org',
      nested: [1, 2],
    });
  });
});
