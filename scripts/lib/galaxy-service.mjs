// Learning Galaxy — shared HTTP service layer for the Netlify functions (mcp.ts, api.ts).
// Plain Request -> Response so it can be tested with fake Requests. Static imports only (Netlify bundles it).
//   handleHttp(req, { env, makeReg?, limiter?, failLimiter?, log? }) -> Promise<Response>
// Routes: /api/mcp (JSON-RPC MCP; Bearer or ?key=), /api/v1/tools, /api/v1/tools/<name>, /api/v1/openapi.json (Bearer only).
// Never logs or echoes keys, URLs or bodies.
import { createHash, timingSafeEqual } from 'node:crypto';
import AC from '../../app/lg-agent-core.js';
import { makeTools, supabaseStore } from '../galaxy-tools.mjs';
import { handleRaw, toolSchemas, openApiDoc, DEFAULT_SERVER_INFO } from './mcp-core.mjs';

export const MIN_KEY_LENGTH = 24;
export const MAX_BODY = 1024 * 1024;

/** Fixed-window counter: hit() -> true while under `limit` calls per `windowMs`. */
export function createLimiter({ limit = 120, windowMs = 60_000, now = () => Date.now() } = {}) {
  let start = 0, n = 0;
  return { hit() { const t = now(); if (t - start >= windowMs) { start = t; n = 0; } n++; return n <= limit; }, reset() { start = 0; n = 0; } };
}
const sharedLimiter = createLimiter(), sharedFailLimiter = createLimiter({ limit: 30 });

/** Constant-time string comparison (digests have equal length, so length never leaks). */
export function safeEqual(a, b) {
  const ha = createHash('sha256').update(String(a)).digest(), hb = createHash('sha256').update(String(b)).digest();
  return timingSafeEqual(ha, hb);
}

/** Production registry: Supabase lg_docs store. Delete tools stay refused unless GALAXY_ALLOW_DELETE=1. */
export function defaultMakeReg(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) throw new Error('not configured');
  return makeTools(supabaseStore(env), { allowDelete: env.GALAXY_ALLOW_DELETE === '1' });
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type, accept, mcp-protocol-version, mcp-session-id',
  'access-control-max-age': '86400',
};
const json = (status, body, extra = {}) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { ...CORS, 'content-type': 'application/json', 'cache-control': 'no-store', ...extra } });
const err = (status, error, extra) => json(status, { error }, extra);

function suppliedKey(req, url, allowQuery) {
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.get('authorization') || '');
  if (m) return m[1].trim();
  if (allowQuery) return url.searchParams.get('key') || '';
  return '';
}

/** Companion-only view of the registry: the voice tablet's tools and nothing else (no Atlas, no notes). */
export const COMPANION_TOOLS = ['companion_get', 'companion_task_add', 'companion_task_done', 'companion_tracker_mark', 'companion_command', 'companion_apply'];
export const COMPANION_INSTRUCTIONS = `You are connected to ONE app: Companion, a wall-mounted voice tablet (alarms, routines, tasks, trackers, widgets, YouTube mantras). For every request that came from the tablet, use ONLY these tools: companion_get to read its state, companion_task_add / companion_task_done / companion_tracker_mark for tasks and habits, companion_apply to edit, remove or replace anything (tasks, alarms, reminders, routines, widgets, saved, links, trackers, settings), and companion_command to make the tablet act (play, volume, speak). companion_command text is run like a spoken command (examples: play mantra, volume 30, sleep timer 20 minutes, set alarm for 6 30 am, create counter water, add milk to groceries, search youtube for om namah shivaya, save this) or spoken aloud with the prefix 'say ', e.g. 'say Good night Arpit'. Do not touch any other app or connector for these requests. The only exception is a request that needs live internet information (news, facts, prices): look it up, then deliver a short answer to the tablet with companion_command 'say ...'. Always finish by confirming on the tablet with a short 'say ...' (max two sentences).`;
export function companionReg(reg) {
  const tools = new Map([...reg.tools].filter(([n]) => COMPANION_TOOLS.includes(n)));
  return { ...reg, tools, names: () => [...tools.keys()] };
}

export async function handleHttp(req, { env = {}, makeReg = defaultMakeReg, limiter = sharedLimiter, failLimiter = sharedFailLimiter, log } = {}) {
  try {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const isCompanion = path === '/api/mcp-companion';
    const isMcp = path === '/api/mcp' || isCompanion;
    const isApi = path === '/api/v1' || path.startsWith('/api/v1/');
    if (!isMcp && !isApi) return err(404, 'Not found');
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    const key = env.GALAXY_API_KEY || '';
    if (key.length < MIN_KEY_LENGTH) return err(503, 'GALAXY_API_KEY not configured');

    const supplied = suppliedKey(req, url, isMcp);
    let ok = safeEqual(supplied, key), restricted = false;
    // Optional second key that can only drive the tablet (companion tools): safe to embed in the public remote/tablet pages.
    const ckey = env.COMPANION_API_KEY || '';
    if (!ok && ckey.length >= MIN_KEY_LENGTH && safeEqual(supplied, ckey)) { ok = true; restricted = true; }
    if (restricted && isMcp && !isCompanion) return err(403, 'This key only works on /api/mcp-companion');
    if (!ok) {
      if (!failLimiter.hit()) return err(429, 'Too many requests', { 'retry-after': '60' });
      return err(401, 'Unauthorized', { 'www-authenticate': 'Bearer' });
    }
    if (!limiter.hit()) return err(429, 'Rate limit exceeded (120 calls/minute)', { 'retry-after': '60' });

    const allowDelete = env.GALAXY_ALLOW_DELETE === '1';
    const ctx = { confirm: async () => allowDelete }; // the remote caller can never approve its own destructive call
    const body = async () => { const t = await req.text(); return t.length > MAX_BODY ? null : t; };

    if (isMcp) {
      if (req.method === 'GET') {
        if ((req.headers.get('accept') || '').includes('text/event-stream')) return err(405, 'This server answers POST only (no SSE stream).', { allow: 'POST, GET, OPTIONS' });
        return json(200, { name: DEFAULT_SERVER_INFO.name, description: 'Learning Galaxy MCP server (Streamable HTTP, JSON-RPC 2.0). POST JSON-RPC messages here with Authorization: Bearer <GALAXY_API_KEY>. See docs/MCP.md.', protocolVersions: ['2025-03-26', '2024-11-05'], rest: '/api/v1/openapi.json' });
      }
      if (req.method !== 'POST') return err(405, 'Method not allowed', { allow: 'POST, GET, OPTIONS' });
      const text = await body(); if (text === null) return err(413, 'Request too large');
      const r = await handleRaw(text, isCompanion ? { reg: companionReg(makeReg(env)), ctx, serverInfo: { name: 'companion-tablet', version: '1.0.0' }, instructions: COMPANION_INSTRUCTIONS } : { reg: makeReg(env), ctx });
      return r.body === null ? new Response(null, { status: r.status, headers: CORS }) : json(r.status, r.body);
    }

    // ---- REST (/api/v1/*), Bearer only
    const sub = path.slice('/api/v1'.length).replace(/^\//, '');
    const reg = makeReg(env);
    if (restricted && !sub.startsWith('tools/')) return err(403, 'This key only calls companion tools');
    if (sub === 'openapi.json') { if (req.method !== 'GET') return err(405, 'Method not allowed'); return json(200, openApiDoc(reg, { serverUrl: url.origin })); }
    if (sub === 'tools') { if (req.method !== 'GET') return err(405, 'Method not allowed'); return json(200, { tools: toolSchemas(reg).map((t) => ({ ...t, group: reg.tools.get(t.name).group })), catalog: AC.catalogLines(reg, {}) }); }
    if (sub.startsWith('tools/')) {
      const name = decodeURIComponent(sub.slice(6));
      if (!reg.tools.has(name)) return err(404, 'Unknown tool: ' + AC.clip(name, 60));
      if (restricted && reg.tools.get(name).group !== 'companion') return err(403, 'This key only calls companion tools');
      if (req.method !== 'POST') return err(405, 'Use POST with a JSON body of arguments', { allow: 'POST' });
      const text = await body(); if (text === null) return err(413, 'Request too large');
      let args = {};
      if (text.trim()) { try { args = JSON.parse(text); } catch { return err(400, 'Body must be a JSON object of tool arguments'); } if (!args || typeof args !== 'object' || Array.isArray(args)) return err(400, 'Body must be a JSON object of tool arguments'); }
      return json(200, await AC.call(reg, name, args, ctx));
    }
    return err(404, 'Not found');
  } catch {
    try { if (log) log('galaxy-service: internal error'); } catch { /* ignore */ }
    return err(500, 'Internal error');
  }
}
