#!/usr/bin/env node
/**
 * Fails if secrets would be committed or shipped to the browser.
 *
 *   node scripts/check-secrets.mjs           scan the repository files (git-tracked + untracked, honouring .gitignore)
 *   node scripts/check-secrets.mjs --bundle  also scan the built client bundle (.next/static) after `npm run build`
 *
 * Plain Node (no dependencies) so it runs anywhere, including CI before `npm ci`.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = process.cwd();
const findings = [];

/** Patterns for real credential values (placeholders such as `<project-ref>` or empty values never match). */
const SECRET_PATTERNS = [
  { name: 'JWT (Supabase anon/service-role key or other token)', re: /eyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{20,}/ },
  { name: 'Supabase secret key', re: /\bsb_secret_[A-Za-z0-9_-]{16,}/ },
  { name: 'Supabase personal access token', re: /\bsbp_[A-Za-z0-9]{30,}/ },
  { name: 'Private key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: 'GitHub token', re: /\bgh[pousr]_[A-Za-z0-9]{30,}/ },
  {
    name: 'Credential assignment',
    re: /\b(SUPABASE_SERVICE_ROLE_KEY|API_FOOTBALL_KEY|CRON_SECRET|SUPABASE_ACCESS_TOKEN|SUPABASE_DB_PASSWORD)\s*[=:]\s*["']?(?![<$])[A-Za-z0-9_\-./+]{16,}/,
  },
];

/** Names that must never appear in code shipped to the browser. */
const BUNDLE_FORBIDDEN = ['SUPABASE_SERVICE_ROLE_KEY', 'API_FOOTBALL_KEY', 'CRON_SECRET', 'x-apisports-key', 'service_role'];

function listRepoFiles() {
  try {
    const out = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const files = out.split('\0').filter(Boolean);
    // Outside a dedicated repository git may list nothing useful; fall back to walking.
    if (files.length > 0 && files.includes('package.json')) return files;
  } catch {
    // not a git repository
  }
  const skip = new Set(['node_modules', '.next', '.git', 'coverage', '.vercel', '.temp']);
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      if (skip.has(entry)) continue;
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else files.push(relative(root, full));
    }
  };
  walk(root);
  return files;
}

function scanText(file, text, patterns) {
  text.split('\n').forEach((line, i) => {
    // Explicit, reviewable opt-out for obvious test fixtures.
    if (line.includes('check-secrets: allow')) return;
    for (const p of patterns) if (p.re.test(line)) findings.push(`${file}:${i + 1}  ${p.name}`);
  });
}

// 1. Repository files
const repoFiles = listRepoFiles().filter((f) => !/\.(png|jpe?g|gif|webp|ico|woff2?|ttf)$/i.test(f) && !f.endsWith('package-lock.json'));
for (const file of repoFiles) {
  if (/(^|\/)\.env(\.[^/]*)?$/.test(file) && !file.endsWith('.env.example')) {
    findings.push(`${file}  environment file must not be committed (add it to .gitignore)`);
    continue;
  }
  const full = join(root, file);
  // Nested repositories show up as directory entries; skip anything that is not a regular file.
  if (!existsSync(full) || !statSync(full).isFile() || statSync(full).size > 2_000_000) continue;
  scanText(file, readFileSync(full, 'utf8'), SECRET_PATTERNS);
}

// 2. Client bundle (optional)
if (process.argv.includes('--bundle')) {
  const dir = join(root, '.next', 'static');
  if (!existsSync(dir)) {
    findings.push('.next/static not found: run `npm run build` before --bundle');
  } else {
    const walk = (d) => {
      for (const entry of readdirSync(d)) {
        const full = join(d, entry);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.(js|css|html|json)$/.test(entry)) {
          const text = readFileSync(full, 'utf8');
          for (const name of BUNDLE_FORBIDDEN) if (text.includes(name)) findings.push(`${relative(root, full)}  client bundle contains "${name}"`);
          scanText(relative(root, full), text, SECRET_PATTERNS.filter((p) => p.name !== 'Credential assignment'));
        }
      }
    };
    walk(dir);
  }
}

if (findings.length > 0) {
  console.error(`✗ ${findings.length} potential secret exposure(s):\n  ${findings.join('\n  ')}`);
  process.exit(1);
}
console.log(`✓ No secrets found in ${repoFiles.length} repository files${process.argv.includes('--bundle') ? ' or the client bundle' : ''}.`);
