// Generates the admin password, its PBKDF2 verifier, and the signing/encryption secrets.
// Writes .dev.vars (gitignored) and prints the credentials once.
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const password = randomBytes(24).toString('base64url'); // 32 chars, ~192 bits
const salt = randomBytes(16);
// Must match `PBKDF2_ITERATIONS` in worker/auth.ts. Legacy 10k hashes still
// verify and are upgraded on the next successful password login.
const iterations = 100_000;
const hash = pbkdf2Sync(password, salt, iterations, 32, 'sha256');
const verifier = `pbkdf2-sha256:${iterations}:${salt.toString('hex')}:${hash.toString('hex')}`;
const sessionSecret = randomBytes(32).toString('hex');
// Rotating STORAGE_SECRET makes every saved S3 credential unreadable; re-enter
// the keys in the admin storage page afterwards.
const storageSecret = randomBytes(32).toString('hex');

const devVars = [
  `ADMIN_USERNAME=admin`,
  `ADMIN_PASSWORD_HASH=${verifier}`,
  `SESSION_SECRET=${sessionSecret}`,
  `STORAGE_SECRET=${storageSecret}`,
  `SITE_NAME=小绿网盘`,
  `ALLOWED_ORIGINS=https://pan.saibamidori.com,https://midori-drive.gytxtx.workers.dev,http://127.0.0.1:8787,http://localhost:5173`,
  '',
].join('\n');

writeFileSync(new URL('../.dev.vars', import.meta.url), devVars, 'utf8');

console.log(
  JSON.stringify(
    {
      password,
      username: 'admin',
      verifier,
      sessionSecret,
      storageSecret,
    },
    null,
    2,
  ),
);
