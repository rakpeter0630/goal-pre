#!/usr/bin/env node
/**
 * Smoke-tests a deployed GoalPredict site. Read-only: only GET requests, no login.
 *
 *   node scripts/verify-deployment.mjs https://your-app.vercel.app
 *
 * Exits 1 if any check fails.
 */
const base = (process.argv[2] ?? '').replace(/\/+$/, '');
if (!/^https?:\/\//.test(base)) {
  console.error('usage: node scripts/verify-deployment.mjs https://your-app.vercel.app');
  process.exit(2);
}

const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok, detail });

async function get(path) {
  const started = Date.now();
  const res = await fetch(base + path, { redirect: 'manual', headers: { 'user-agent': 'goalpredict-verify/1.0' } });
  const body = res.headers.get('content-type')?.includes('text/html') ? await res.text() : '';
  return { res, body, ms: Date.now() - started };
}

const LEAKS = [/service_role/, /x-apisports-key/i, /SUPABASE_SERVICE_ROLE_KEY/, /API_FOOTBALL_KEY/, /\bsb_secret_/];

// Public pages render
for (const path of ['/', '/fixtures/today', '/fixtures/upcoming', '/leagues', '/predictions', '/accuracy', '/login', '/register']) {
  try {
    const { res, body, ms } = await get(path);
    check(`GET ${path} → 200`, res.status === 200, `${res.status} in ${ms} ms`);
    if (path === '/') {
      check('Home page renders GoalPredict', body.includes('GoalPredict'));
      check('Production does not serve development fixtures', !body.includes('Development fixtures'), 'GOALPREDICT_DATA_SOURCE must not be "fixtures"');
    }
    const leak = LEAKS.find((re) => re.test(body));
    check(`${path} contains no secret markers`, !leak, leak ? `matched ${leak}` : '');
  } catch (error) {
    check(`GET ${path}`, false, String(error));
  }
}

// Security headers
try {
  const { res } = await get('/');
  for (const h of ['content-security-policy', 'strict-transport-security', 'x-content-type-options', 'x-frame-options', 'referrer-policy']) {
    check(`Header ${h}`, res.headers.has(h));
  }
  check('No X-Powered-By header', !res.headers.has('x-powered-by'));
} catch (error) {
  check('Security headers', false, String(error));
}

// Protected and error routes
try {
  const { res } = await get('/admin');
  const location = res.headers.get('location') ?? '';
  check('/admin redirects signed-out visitors to /login', [302, 303, 307, 308].includes(res.status) && location.includes('/login'), `${res.status} → ${location || '(none)'}`);
} catch (error) {
  check('/admin protection', false, String(error));
}
for (const [path, expected] of [
  ['/matches/00000000-0000-0000-0000-000000000000', [404]],
  ['/leagues/this-league-does-not-exist', [404]],
  ['/api/cron/football-sync?job=sync-fixtures', [401, 404]],
]) {
  try {
    const { res } = await get(path);
    check(`GET ${path} → ${expected.join(' or ')}`, expected.includes(res.status), String(res.status));
  } catch (error) {
    check(`GET ${path}`, false, String(error));
  }
}

const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? `  (${r.detail})` : ''}`);
console.log(`\n${results.length - failed.length}/${results.length} checks passed for ${base}`);
process.exit(failed.length > 0 ? 1 : 0);
