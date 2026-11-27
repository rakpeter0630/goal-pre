/**
 * Validates environment variables without printing their values.
 *
 *   npm run check:env -- web    variables the website needs (Vercel)
 *   npm run check:env -- jobs   variables the background jobs need (GitHub Actions)
 *
 * Reads process.env (load .env.local yourself, e.g. `node --env-file=.env.local`, or run in CI).
 */
import { parseServerEnv } from '@/config/env.server';
import { getWebEnv } from '@/config/env.web';

const target = process.argv[2] ?? 'web';
if (target !== 'web' && target !== 'jobs') {
  console.error('usage: npm run check:env -- <web|jobs>');
  process.exit(2);
}

const problems: string[] = [];
const notes: string[] = [];

// Anything public must not look like a secret.
const PUBLIC_ALLOWED = new Set(['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY']);
for (const name of Object.keys(process.env)) {
  if (!name.startsWith('NEXT_PUBLIC_') || PUBLIC_ALLOWED.has(name)) continue;
  if (/SECRET|SERVICE|PRIVATE|PASSWORD|TOKEN|API_FOOTBALL/i.test(name)) problems.push(`${name}: looks like a secret but is NEXT_PUBLIC_ (would be sent to browsers)`);
  else notes.push(`${name}: unexpected public variable`);
}

const anon = process.env['NEXT_PUBLIC_SUPABASE_ANON_KEY'] ?? '';
if (/service_role/.test(Buffer.from(anon.split('.')[1] ?? '', 'base64url').toString('utf8')) || anon.startsWith('sb_secret_')) {
  problems.push('NEXT_PUBLIC_SUPABASE_ANON_KEY contains a service-role/secret key: use the anon (publishable) key');
}

try {
  if (target === 'web') {
    const env = getWebEnv();
    if (env.GOALPREDICT_DATA_SOURCE === 'fixtures') notes.push('GOALPREDICT_DATA_SOURCE=fixtures: development data only');
    const present = (n: string) => Boolean(process.env[n]);
    notes.push(
      present('SUPABASE_SERVICE_ROLE_KEY')
        ? 'SUPABASE_SERVICE_ROLE_KEY set: admin "Run job" buttons enabled'
        : 'SUPABASE_SERVICE_ROLE_KEY not set: admin "Run job" buttons disabled (scheduled jobs still run in GitHub Actions)',
    );
  } else {
    const env = parseServerEnv(process.env);
    if (env.FOOTBALL_DATA_PROVIDER === 'mock') problems.push('FOOTBALL_DATA_PROVIDER must be football-data or api-football for scheduled jobs');
  }
} catch (error) {
  problems.push(error instanceof Error ? error.message : String(error));
}

for (const n of notes) console.log(`• ${n}`);
if (problems.length > 0) {
  console.error(`✗ ${target} environment has ${problems.length} problem(s):\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(`✓ ${target} environment is valid (values not shown).`);
