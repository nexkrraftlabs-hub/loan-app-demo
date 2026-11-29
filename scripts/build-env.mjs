import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const envFiles = ['.env.local', '.env'];
const fileEnv = {};

for (const file of envFiles) {
  const full = path.join(root, file);
  if (!fs.existsSync(full)) continue;
  for (const line of fs.readFileSync(full, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const k = trimmed.slice(0, eq).trim();
    const v = trimmed.slice(eq + 1).trim();
    if (!(k in fileEnv)) fileEnv[k] = v;
  }
}

const supabaseUrl = process.env.SUPABASE_URL || fileEnv.SUPABASE_URL || '';
const supabaseKey =
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  fileEnv.SUPABASE_PUBLISHABLE_KEY ||
  fileEnv.SUPABASE_ANON_KEY ||
  '';

if (!supabaseUrl || !supabaseKey) {
  console.error('Missing SUPABASE_URL or SUPABASE_PUBLISHABLE_KEY / SUPABASE_ANON_KEY');
  process.exit(1);
}

const out = `/**
 * Public Supabase client configuration (publishable key only — protected by RLS).
 * Override via window.__SRS_CONFIG__ or regenerate with: npm run build:env
 */
(function (globalScope) {
  const existing = globalScope.__SRS_CONFIG__ || {};
  globalScope.__SRS_CONFIG__ = Object.assign(
    {
      supabaseUrl: ${JSON.stringify(supabaseUrl)},
      supabasePublishableKey: ${JSON.stringify(supabaseKey)},
      siteUrl: globalScope.location ? globalScope.location.origin : ''
    },
    existing
  );
})(typeof window !== 'undefined' ? window : globalThis);
`;

fs.writeFileSync(path.join(root, 'assets', 'js', 'supabase-config.js'), out, 'utf8');
console.log('Generated assets/js/supabase-config.js');
