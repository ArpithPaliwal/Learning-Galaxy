#!/usr/bin/env node
// Local stdio MCP server for Claude Desktop / Claude Code on the learner's PC.
// Newline-delimited JSON-RPC on stdin/stdout; logs only to stderr (never values).
// Env: SUPABASE_URL, SUPABASE_SERVICE_KEY (+ LG_USER_ID, GALAXY_ALLOW_DELETE=1). Missing ones are read from
// %LOCALAPPDATA%/learning-galaxy/mirror.env (KEY=VALUE lines). Same handler as the HTTP function.
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { makeTools, supabaseStore } from './galaxy-tools.mjs';
import { handleRaw } from './lib/mcp-core.mjs';

/** Parse KEY=VALUE lines (quotes stripped, # comments skipped). Exported for tests. */
export function parseEnvFile(text) {
  const out = {};
  for (const line of String(text).split(/\r?\n/)) { const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/); if (m && !line.trim().startsWith('#')) out[m[1]] = m[2].replace(/^["']|["']$/g, ''); }
  return out;
}

export function loadEnv(env = process.env) {
  const f = join(env.LOCALAPPDATA || join(env.HOME || '.', '.config'), 'learning-galaxy', 'mirror.env');
  const merged = { ...env };
  if ((!merged.SUPABASE_URL || !merged.SUPABASE_SERVICE_KEY) && existsSync(f)) { try { for (const [k, v] of Object.entries(parseEnvFile(readFileSync(f, 'utf8')))) if (!merged[k]) merged[k] = v; } catch { /* unreadable: handled below */ } }
  return merged;
}

export function serve({ input = process.stdin, output = process.stdout, env = loadEnv(), makeReg } = {}) {
  const allowDelete = env.GALAXY_ALLOW_DELETE === '1';
  const ctx = { confirm: async () => allowDelete };
  let reg = null;
  const getReg = () => reg || (reg = makeReg ? makeReg(env) : (() => {
    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) throw new Error('SUPABASE_URL / SUPABASE_SERVICE_KEY missing (set them or put them in %LOCALAPPDATA%/learning-galaxy/mirror.env)');
    return makeTools(supabaseStore(env), { allowDelete });
  })());
  const pending = new Set();
  const rl = createInterface({ input, crlfDelay: Infinity });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    const p = (async () => {
      let r;
      try { r = await handleRaw(line, { reg: getReg(), ctx }); }
      catch (e) { process.stderr.write('galaxy-mcp: ' + String(e && e.message || e).replace(/eyJ[\w.-]+/g, '***') + '\n'); r = { body: { jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal error (check galaxy-mcp stderr)' } } }; }
      if (r.body !== null && r.body !== undefined) output.write(JSON.stringify(r.body) + '\n');
    })().finally(() => pending.delete(p));
    pending.add(p);
  });
  return new Promise((resolve) => rl.on('close', async () => { await Promise.all([...pending]); resolve(); }));
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) await serve();
