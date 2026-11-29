import { readFileSync } from 'node:fs';

/**
 * Minimal reader for `wrangler.jsonc`, the single source of truth for the
 * runtime configuration integration tests must mirror.
 */

const WRANGLER_CONFIG_URL = new URL('../../wrangler.jsonc', import.meta.url);

/** Strips `//` and block comments plus trailing commas, leaving string bodies intact. */
export function parseJsonc(text: string): unknown {
  let output = '';
  let inString = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    const next = text[index + 1];

    if (inLineComment) {
      if (char === '\n') {
        inLineComment = false;
        output += char;
      }
      continue;
    }
    if (inBlockComment) {
      if (char === '*' && next === '/') {
        inBlockComment = false;
        index += 1;
      } else if (char === '\n') {
        output += char;
      }
      continue;
    }
    if (inString) {
      output += char;
      if (char === '\\') {
        output += next ?? '';
        index += 1;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }
    if (char === '"') {
      inString = true;
      output += char;
      continue;
    }
    if (char === '/' && next === '/') {
      inLineComment = true;
      index += 1;
      continue;
    }
    if (char === '/' && next === '*') {
      inBlockComment = true;
      index += 1;
      continue;
    }
    if (char === ',') {
      let lookahead = index + 1;
      while (lookahead < text.length && /\s/.test(text[lookahead]!)) lookahead += 1;
      if (text[lookahead] === '}' || text[lookahead] === ']') continue;
    }
    output += char;
  }

  return JSON.parse(output);
}

export function readWranglerConfig(path: string | URL = WRANGLER_CONFIG_URL): Record<string, unknown> {
  return parseJsonc(readFileSync(path, 'utf8')) as Record<string, unknown>;
}

/** The `compatibility_date` Miniflare must use so tests track the real deploy target. */
export function readWranglerCompatibilityDate(path: string | URL = WRANGLER_CONFIG_URL): string {
  const value = readWranglerConfig(path).compatibility_date;
  if (typeof value !== 'string' || value === '') {
    throw new Error(`wrangler.jsonc is missing "compatibility_date" (${String(path)})`);
  }
  return value;
}
