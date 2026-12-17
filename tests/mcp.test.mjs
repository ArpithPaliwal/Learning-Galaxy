// MCP server + REST service against an in-memory store (no network).
import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTools } from '../scripts/galaxy-tools.mjs';
import { handleJsonRpc, handleRaw, toolSchemas, openApiDoc } from '../scripts/lib/mcp-core.mjs';
import { handleHttp, createLimiter, safeEqual } from '../scripts/lib/galaxy-service.mjs';
import { serve, parseEnvFile } from '../scripts/galaxy-mcp.mjs';

const KEY = 'k'.repeat(10) + 'SECRET-test-key-' + 'z'.repeat(10); // 36 chars
function mem() { const cols = { knowledge: {}, tasks: {}, topics: {}, categories: {} }; return { cols, store: { all: async (c) => JSON.parse(JSON.stringify(cols[c] || {})), put: async (c, id, d) => { (cols[c] = cols[c] || {})[id] = JSON.parse(JSON.stringify(d)); }, del: async (c, id) => { delete cols[c][id]; } } }; }
const rpc = (method, params, id = 1) => ({ jsonrpc: '2.0', id, method, params });
const parse = (r) => JSON.parse(r.content[0].text);

test('initialize handshake, notification, ping', async () => {
  const reg = makeTools(mem().store);
  const init = await handleJsonRpc(rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } }), { reg });
  assert.equal(init.result.protocolVersion, '2025-03-26'); assert.ok(init.result.capabilities.tools); assert.equal(init.result.serverInfo.name, 'learning-galaxy');
  assert.match(init.result.instructions, /search before you create/i); assert.match(init.result.instructions, /site_describe/); assert.match(init.result.instructions, /NEVER delete/);
  assert.equal((await handleJsonRpc(rpc('initialize', { protocolVersion: '2024-11-05' }), { reg })).result.protocolVersion, '2024-11-05');
  assert.equal((await handleJsonRpc(rpc('initialize', { protocolVersion: '1999-01-01' }), { reg })).result.protocolVersion, '2025-03-26');
  assert.equal(await handleJsonRpc({ jsonrpc: '2.0', method: 'notifications/initialized' }, { reg }), null);
  assert.equal(await handleJsonRpc({ jsonrpc: '2.0', method: 'whatever/unknown' }, { reg }), null, 'unknown notifications are ignored');
  assert.deepEqual((await handleJsonRpc(rpc('ping'), { reg })).result, {});
  assert.equal((await handleJsonRpc(rpc('nope'), { reg })).error.code, -32601);
  assert.equal((await handleJsonRpc({ foo: 1 }, { reg })).error.code, -32600);
});

test('tools/list mirrors the registry; schemas are valid and annotated', async () => {
  const reg = makeTools(mem().store);
  const r = (await handleJsonRpc(rpc('tools/list'), { reg })).result.tools;
  assert.deepEqual(r.map((t) => t.name).sort(), reg.names().sort());
  for (const t of r) {
    assert.equal(t.inputSchema.type, 'object'); assert.equal(typeof t.inputSchema.properties, 'object');
    assert.ok(Array.isArray(t.inputSchema.required) && t.inputSchema.required.every((x) => typeof x === 'string' && x in t.inputSchema.properties), t.name);
    for (const [k, p] of Object.entries(t.inputSchema.properties)) assert.ok(['string', 'integer', 'number', 'boolean', 'array', 'object'].includes(p.type), t.name + '.' + k);
    assert.ok(t.description.length > 5); assert.equal(typeof t.annotations.readOnlyHint, 'boolean');
    const def = reg.tools.get(t.name);
    assert.equal(t.annotations.readOnlyHint, !def.write); assert.equal(t.annotations.destructiveHint, !!def.danger);
    assert.deepEqual(t.inputSchema.required, Object.entries(def.args).filter(([, s]) => s.req).map(([k]) => k));
  }
  const create = r.find((t) => t.name === 'atlas_create'); assert.ok(create.inputSchema.required.includes('title'));
  assert.deepEqual(create.inputSchema.properties.type.enum, ['area', 'topic', 'concept', 'resource', 'project', 'note']);
  const search = r.find((t) => t.name === 'atlas_search'); assert.equal(search.inputSchema.properties.limit.minimum, 1); assert.equal(search.inputSchema.properties.limit.maximum, 20);
  assert.equal(search.annotations.readOnlyHint, true);
  assert.equal(r.find((t) => t.name === 'atlas_delete').annotations.destructiveHint, true);
  assert.equal(toolSchemas(reg).length, r.length);
});

test('tools/call: success, ok:false -> isError, repair hints through MCP, unknown tool, bad arguments', async () => {
  const { cols, store } = mem(); const reg = makeTools(store);
  const call = (name, args) => handleJsonRpc(rpc('tools/call', { name, arguments: args }), { reg });
  const ok = await call('atlas_create', { title: 'RAG', type: 'topic' });
  assert.equal(ok.result.isError, undefined); assert.equal(parse(ok.result).ok, true); assert.equal(Object.keys(cols.knowledge).length, 1);
  assert.equal(parse((await call('atlas_search', { query: 'rag' })).result).result[0].title, 'RAG');
  const missing = await call('atlas_create', {}); assert.equal(missing.result.isError, true); assert.match(parse(missing.result).hint, /Example/);
  const sloppy = parse((await call('atlas_create', { name: 'Fine tuning', type: 'topc' })).result); assert.equal(sloppy.ok, true); assert.ok(sloppy.notes.length >= 1);
  const badEnum = await call('atlas_create', { title: 'x', type: 'bananas' }); assert.equal(badEnum.result.isError, true); assert.match(parse(badEnum.result).error, /one of/);
  assert.equal((await call('atlas_get', { id: 'zzzz-none' })).result.isError, true);
  const u = await call('atlas_creat', {}); assert.equal(u.error.code, -32602); assert.equal(u.id, 1);
  assert.equal((await handleJsonRpc(rpc('tools/call', {}), { reg })).error.code, -32602);
  assert.equal((await handleJsonRpc(rpc('tools/call', { name: 'overview', arguments: 'x' }), { reg })).error.code, -32602);
  assert.equal(parse((await call('overview', undefined)).result).ok, true);
});

test('malformed JSON, batch and notifications over raw transport', async () => {
  const reg = makeTools(mem().store);
  const bad = await handleRaw('{not json', { reg }); assert.equal(bad.body.error.code, -32700);
  assert.equal((await handleRaw('[]', { reg })).body.error.code, -32600);
  const batch = await handleRaw(JSON.stringify([rpc('ping', {}, 1), { jsonrpc: '2.0', method: 'notifications/initialized' }, rpc('tools/list', {}, 'b')]), { reg });
  assert.equal(batch.body.length, 2); assert.deepEqual(batch.body.map((x) => x.id), [1, 'b']);
  const note = await handleRaw(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }), { reg }); assert.equal(note.status, 202); assert.equal(note.body, null);
  const onlyNotes = await handleRaw(JSON.stringify([{ jsonrpc: '2.0', method: 'notifications/initialized' }]), { reg }); assert.equal(onlyNotes.body, null);
});

test('destructive tool is refused unless the human enabled it; the caller cannot approve itself', async () => {
  const { cols, store } = mem(); const reg = makeTools(store, { allowDelete: true });
  await reg.tools.get('atlas_create').run({ title: 'Keep me' }); const [id] = Object.keys(cols.knowledge);
  const refused = await handleJsonRpc(rpc('tools/call', { name: 'atlas_delete', arguments: { id, confirm: true } }), { reg, ctx: {} });
  assert.equal(refused.result.isError, true); assert.match(parse(refused.result).error, /not approve/); assert.equal(Object.keys(cols.knowledge).length, 1);
  const allowed = await handleJsonRpc(rpc('tools/call', { name: 'atlas_delete', arguments: { id } }), { reg, ctx: { confirm: async () => true } });
  assert.equal(parse(allowed.result).ok, true); assert.equal(Object.keys(cols.knowledge).length, 0);
});

/* ------------------------------------------------------------------ HTTP layer */
const BASE = 'https://galaxy.test';
const R = (path, { method = 'GET', headers = {}, body } = {}) => new Request(BASE + path, { method, headers, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
const bearer = (k = KEY) => ({ authorization: 'Bearer ' + k, 'content-type': 'application/json' });
function setup(envExtra = {}) {
  const m = mem(); const logs = []; const orig = { log: console.log, error: console.error, warn: console.warn, info: console.info };
  for (const k of Object.keys(orig)) console[k] = (...a) => logs.push(a.join(' '));
  const restore = () => Object.assign(console, orig);
  const env = { GALAXY_API_KEY: KEY, ...envExtra };
  const makeReg = (e) => makeTools(m.store, { allowDelete: e.GALAXY_ALLOW_DELETE === '1' });
  const h = (req, o = {}) => handleHttp(req, { env, makeReg, limiter: createLimiter({ limit: 1000 }), failLimiter: createLimiter({ limit: 1000 }), log: (...a) => logs.push(a.join(' ')), ...o });
  return { m, logs, restore, h, env };
}

test('HTTP auth: 503 when key missing/short, 401 wrong/absent, Bearer OK, ?key= only on /api/mcp', async () => {
  const s = setup(); const out = [];
  try {
    const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };
    for (const env of [{}, { GALAXY_API_KEY: 'short-key' }, { GALAXY_API_KEY: 'x'.repeat(23) }]) {
      const r = await s.h(R('/api/mcp', { method: 'POST', headers: bearer('x'.repeat(23)), body: ping }), { env }); out.push(await r.clone().text());
      assert.equal(r.status, 503); assert.deepEqual(JSON.parse(out.at(-1)), { error: 'GALAXY_API_KEY not configured' });
    }
    const wrong = await s.h(R('/api/mcp', { method: 'POST', headers: bearer('wrong-key-wrong-key-wrong-key!'), body: ping })); assert.equal(wrong.status, 401); const wb = await wrong.text(); out.push(wb);
    const none = await s.h(R('/api/mcp', { method: 'POST', body: ping })); assert.equal(none.status, 401); const nb = await none.text(); out.push(nb);
    assert.equal(nb, wb, '401 body identical whether key is wrong or missing');
    const good = await s.h(R('/api/mcp', { method: 'POST', headers: bearer(), body: ping })); assert.equal(good.status, 200); assert.deepEqual((await good.json()).result, {});
    const q = await s.h(R('/api/mcp?key=' + encodeURIComponent(KEY), { method: 'POST', body: ping })); assert.equal(q.status, 200);
    const qBad = await s.h(R('/api/mcp?key=nope', { method: 'POST', body: ping })); assert.equal(qBad.status, 401);
    const rest = await s.h(R('/api/v1/tools?key=' + encodeURIComponent(KEY))); assert.equal(rest.status, 401); out.push(await rest.text());
    assert.equal((await s.h(R('/api/v1/tools', { headers: bearer() }))).status, 200);
    assert.equal((await s.h(R('/api/v1/tools', { headers: { authorization: 'bearer ' + KEY } }))).status, 200, 'scheme is case-insensitive');
    assert.equal((await s.h(R('/api/other', { headers: bearer() }))).status, 404);
    assert.equal(safeEqual('a', 'a'), true); assert.equal(safeEqual('a', 'b'), false); assert.equal(safeEqual('a', 'aa'), false);
    for (const b of out) assert.ok(!b.includes(KEY));
  } finally { s.restore(); }
  assert.ok(!s.logs.some((l) => l.includes(KEY)));
});

test('HTTP /api/mcp: tools/call over POST, notification 202, bad JSON, batch, GET info, CORS preflight, SSE refused', async () => {
  const s = setup(); const bodies = [];
  try {
    const post = async (b) => { const r = await s.h(R('/api/mcp', { method: 'POST', headers: bearer(), body: b })); const t = await r.text(); bodies.push(t); return { status: r.status, text: t, json: t ? JSON.parse(t) : null, r }; };
    const c = await post({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'atlas_create', arguments: { title: 'Via HTTP' } } });
    assert.equal(c.status, 200); assert.equal(c.json.id, 7); assert.equal(Object.keys(s.m.cols.knowledge).length, 1); assert.match(c.r.headers.get('content-type'), /json/);
    const n = await post({ jsonrpc: '2.0', method: 'notifications/initialized' }); assert.equal(n.status, 202); assert.equal(n.text, '');
    const b = await post('{oops'); assert.equal(b.json.error.code, -32700);
    const ba = await post([rpc('ping', {}, 1), rpc('ping', {}, 2)]); assert.equal(ba.json.length, 2);
    const del = await post({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'atlas_delete', arguments: { id: Object.keys(s.m.cols.knowledge)[0] } } });
    assert.equal(del.json.result.isError, true); assert.equal(Object.keys(s.m.cols.knowledge).length, 1, 'no GALAXY_ALLOW_DELETE: refused');
    const pre = await s.h(R('/api/mcp', { method: 'OPTIONS', headers: { origin: 'https://claude.ai', 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' } }));
    assert.equal(pre.status, 204); assert.equal(pre.headers.get('access-control-allow-origin'), '*'); assert.match(pre.headers.get('access-control-allow-headers'), /authorization/); assert.match(pre.headers.get('access-control-allow-methods'), /POST/);
    assert.equal(c.r.headers.get('access-control-allow-origin'), '*');
    const info = await s.h(R('/api/mcp', { headers: bearer() })); assert.equal(info.status, 200); const ij = await info.json(); assert.match(ij.description, /MCP/); bodies.push(JSON.stringify(ij));
    assert.equal((await s.h(R('/api/mcp', { headers: { ...bearer(), accept: 'text/event-stream' } }))).status, 405);
    assert.equal((await s.h(R('/api/mcp', { method: 'POST', headers: bearer(), body: 'x'.repeat(1024 * 1024 + 1) }))).status, 413);
    for (const t of bodies) assert.ok(!t.includes(KEY));
  } finally { s.restore(); }
  assert.ok(!s.logs.some((l) => l.includes(KEY)));
});

test('HTTP delete works only with GALAXY_ALLOW_DELETE=1 (set by the operator, not the caller)', async () => {
  const s = setup({ GALAXY_ALLOW_DELETE: '1' });
  try {
    await s.h(R('/api/v1/tools/atlas_create', { method: 'POST', headers: bearer(), body: { title: 'Gone' } })); const [id] = Object.keys(s.m.cols.knowledge);
    const r = await (await s.h(R('/api/v1/tools/atlas_delete', { method: 'POST', headers: bearer(), body: { id } }))).json(); assert.equal(r.ok, true); assert.equal(Object.keys(s.m.cols.knowledge).length, 0);
  } finally { s.restore(); }
});

test('REST /api/v1: catalog, tool call result shape, repair hints, errors, openapi', async () => {
  const s = setup(); const bodies = [];
  try {
    const get = async (p) => { const r = await s.h(R(p, { headers: bearer() })); const t = await r.text(); bodies.push(t); return { r, j: JSON.parse(t) }; };
    const post = async (p, body) => { const r = await s.h(R(p, { method: 'POST', headers: bearer(), body })); const t = await r.text(); bodies.push(t); return { r, j: JSON.parse(t) }; };
    const cat = await get('/api/v1/tools'); assert.deepEqual(cat.j.tools.map((t) => t.name).sort(), makeTools(mem().store).names().sort()); assert.ok(cat.j.tools[0].inputSchema && cat.j.tools[0].group);
    const created = await post('/api/v1/tools/atlas_create', { title: 'REST item', type: 'topic' }); assert.equal(created.j.ok, true); assert.equal(created.j.write, true);
    const sloppy = await post('/api/v1/tools/atlas_create', { type: 'topic' }); assert.equal(sloppy.r.status, 200); assert.equal(sloppy.j.ok, false); assert.match(sloppy.j.hint, /Example/);
    assert.equal((await post('/api/v1/tools/overview', '')).j.ok, true, 'empty body = no args');
    assert.equal((await post('/api/v1/tools/overview', '[1]')).r.status, 400);
    assert.equal((await post('/api/v1/tools/overview', '{bad')).r.status, 400);
    assert.equal((await post('/api/v1/tools/does_not_exist', {})).r.status, 404);
    assert.equal((await s.h(R('/api/v1/tools/overview', { headers: bearer() }))).status, 405);
    const oa = await get('/api/v1/openapi.json'); assert.equal(oa.j.openapi, '3.1.0'); assert.equal(oa.j.servers[0].url, BASE); assert.ok(oa.j.components.securitySchemes.bearerAuth);
    for (const name of makeTools(mem().store).names()) assert.equal(oa.j.paths['/api/v1/tools/' + name].post.operationId, name);
    assert.deepEqual(oa.j, JSON.parse(JSON.stringify(openApiDoc(makeTools(mem().store), { serverUrl: BASE }))));
    for (const t of bodies) assert.ok(!t.includes(KEY));
  } finally { s.restore(); }
  assert.ok(!s.logs.some((l) => l.includes(KEY)));
});

test('rate limiting returns 429 (and repeated failed auth too, but the right key still passes)', async () => {
  const s = setup();
  try {
    let t = 0; const limiter = createLimiter({ limit: 3, windowMs: 1000, now: () => t });
    const hit = () => s.h(R('/api/v1/tools/overview', { method: 'POST', headers: bearer(), body: {} }), { limiter });
    assert.deepEqual([(await hit()).status, (await hit()).status, (await hit()).status], [200, 200, 200]);
    const r4 = await hit(); assert.equal(r4.status, 429); assert.ok(!(await r4.text()).includes(KEY));
    t = 1500; assert.equal((await hit()).status, 200, 'window resets');
    const failLimiter = createLimiter({ limit: 2 });
    const bad = () => s.h(R('/api/v1/tools', { headers: bearer('wrong-wrong-wrong-wrong-wrong!') }), { failLimiter });
    assert.deepEqual([(await bad()).status, (await bad()).status, (await bad()).status], [401, 401, 429]);
    assert.equal((await s.h(R('/api/v1/tools', { headers: bearer() }), { failLimiter })).status, 200);
  } finally { s.restore(); }
});

test('internal errors are generic and leak nothing', async () => {
  const s = setup(); const logs = [];
  try {
    const r = await s.h(R('/api/mcp', { method: 'POST', headers: bearer(), body: { jsonrpc: '2.0', id: 1, method: 'ping' } }), { makeReg: () => { throw new Error('boom ' + KEY + ' https://x.supabase.co'); }, log: (m) => logs.push(m) });
    const t = await r.text(); assert.equal(r.status, 500); assert.deepEqual(JSON.parse(t), { error: 'Internal error' }); assert.ok(!t.includes(KEY));
    assert.ok(!logs.join('').includes(KEY) && !logs.join('').includes('supabase'));
  } finally { s.restore(); }
});

/* ------------------------------------------------------------------ stdio server */
test('stdio server: newline-delimited JSON-RPC, notifications silent, bad line -> parse error', async () => {
  const { store } = mem(); const input = new PassThrough(), output = new PassThrough(); let out = ''; output.on('data', (d) => { out += d; });
  const done = serve({ input, output, env: {}, makeReg: () => makeTools(store) });
  input.write(JSON.stringify(rpc('initialize', { protocolVersion: '2025-03-26' }, 1)) + '\n');
  input.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  input.write('garbage\n');
  input.write(JSON.stringify(rpc('tools/call', { name: 'atlas_create', arguments: { title: 'Stdio' } }, 2)) + '\r\n');
  input.end(); await done;
  const lines = out.trim().split('\n').map((l) => JSON.parse(l)); assert.equal(lines.length, 3);
  assert.ok(lines.find((l) => l.id === 1).result.serverInfo); assert.equal(lines.find((l) => l.error).error.code, -32700); assert.equal(parse(lines.find((l) => l.id === 2).result).ok, true);
});

test('parseEnvFile reads KEY=VALUE lines; the real stdio script works as a subprocess with a mirror.env (fake values)', () => {
  assert.deepEqual(parseEnvFile('# c\nSUPABASE_URL="https://x.supabase.co"\n  SUPABASE_SERVICE_KEY = abc \r\nBAD LINE\n'), { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_KEY: 'abc' });
  const dir = mkdtempSync(join(tmpdir(), 'lgmcp-')); mkdirSync(join(dir, 'learning-galaxy'));
  writeFileSync(join(dir, 'learning-galaxy', 'mirror.env'), 'SUPABASE_URL=https://fake.invalid\nSUPABASE_SERVICE_KEY=fake-service-key-never-printed\n');
  try {
    const input = [rpc('initialize', { protocolVersion: '2025-03-26' }, 1), { jsonrpc: '2.0', method: 'notifications/initialized' }, rpc('tools/list', {}, 2)].map((m) => JSON.stringify(m)).join('\n') + '\n';
    const env = { ...process.env, LOCALAPPDATA: dir, HOME: dir }; delete env.SUPABASE_URL; delete env.SUPABASE_SERVICE_KEY;
    const r = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/galaxy-mcp.mjs', import.meta.url))], { input, env, encoding: 'utf8', timeout: 20000 });
    const lines = r.stdout.trim().split('\n').map((l) => JSON.parse(l)); assert.equal(lines.length, 2);
    assert.ok(lines[1].result.tools.length >= 10); assert.ok(!r.stdout.includes('fake-service-key') && !r.stderr.includes('fake-service-key'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('/api/mcp-companion exposes only the tablet tools and its own instructions', async () => {
  const s = setup();
  try {
    const call = (method, params) => s.h(new Request('https://x.test/api/mcp-companion?key=' + KEY, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(rpc(method, params)) }));
    const list = await (await call('tools/list', {})).json();
    const names = list.result.tools.map((t) => t.name).sort();
    assert.deepEqual(names, ['companion_apply', 'companion_command', 'companion_get', 'companion_task_add', 'companion_task_done', 'companion_tracker_mark']);
    const init = await (await call('initialize', {})).json();
    assert.match(init.result.instructions, /ONE app: Companion/);
    const bad = await (await call('tools/call', { name: 'atlas_search', arguments: { query: 'x' } })).json();
    assert.ok(bad.error, 'atlas tools are not reachable through the companion endpoint');
    const ok = await (await call('tools/call', { name: 'companion_command', arguments: { text: 'say hello' } })).json();
    assert.match(ok.result.content[0].text, /queued/);
  } finally { s.restore(); }
});

test('COMPANION_API_KEY only reaches companion tools', async () => {
  const CK = 'companion-only-key-0123456789abcdef';
  const s = setup({ COMPANION_API_KEY: CK });
  try {
    const h = (path, body) => s.h(new Request('https://x.test' + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + CK }, body: JSON.stringify(body || {}) }));
    const ok = await h('/api/v1/tools/companion_command', { text: 'say hi' });
    assert.equal(ok.status, 200);
    const bad = await h('/api/v1/tools/atlas_search', { query: 'x' });
    assert.equal(bad.status, 403);
    const mcp = await h('/api/mcp', rpc('tools/list', {}));
    assert.equal(mcp.status, 403);
  } finally { s.restore(); }
});
