// The scheduled/on-demand runner (GitHub Actions): reads the Atlas with the service key, mirrors to Notion, records a status doc.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { run } from '../scripts/notion-mirror.mjs';
import { fakeNotion } from './_helpers/fake-notion.mjs';

const core = createRequire(import.meta.url)('../app/lg-knowledge-core.js');
let seq = 0; const rnd = () => ((++seq * 0.0731) % 1);
const mk = (title, extra = {}) => core.makeItem({ title, ...extra }, { rnd, now: 1000 });
const TOKEN = 'secret_runner_token_1234567890abcdefgh', SERVICE = 'eyJ.service.key.value';

const w_status = { doc: null };
function world({ users = [{ id: 'u1' }], notionFails = false } = {}) {
  w_status.doc = null;
  const fx = fakeNotion(); const a = mk('Area', { type: 'area' }); const b = mk('Child', { parent: a.id, notes: 'n' });
  const rows = [a, b].map((i) => { const { id, ...data } = i; return { path: 'knowledge/' + id, data, updated: 1 }; });
  const writes = []; const seen = [];
  const f = async (url, o = {}) => {
    const u = String(url); seen.push({ u, auth: (o.headers || {}).authorization });
    if (u.startsWith('https://api.notion.com')) { if (notionFails) return { ok: false, status: 401, text: async () => JSON.stringify({ code: 'unauthorized' }), headers: { get: () => null } }; return fx.fetchImpl(url, o); }
    assert.equal(o.headers.authorization, 'Bearer ' + SERVICE); assert.ok(!JSON.stringify(o.headers).includes(TOKEN), 'the Notion token is never sent to Supabase');
    if (u.includes('/auth/v1/admin/users')) return { ok: true, status: 200, text: async () => JSON.stringify({ users }) };
    if (u.includes('path=eq.meta/notionSync')) return { ok: true, status: 200, text: async () => JSON.stringify(w_status.doc ? [{ data: w_status.doc }] : []) };
    if (u.includes('col=eq.knowledge')) { assert.match(u, /user_id=eq\.u1/); return { ok: true, status: 200, text: async () => JSON.stringify(rows) }; }
    if (o.method === 'POST' && u.includes('/rest/v1/lg_docs')) { writes.push(JSON.parse(o.body)[0]); w_status.doc = writes.at(-1).data; return { ok: true, status: 201, text: async () => '' }; }
    return { ok: false, status: 404, text: async () => '' };
  };
  const env = { SUPABASE_URL: 'https://sb.test', SUPABASE_SERVICE_KEY: SERVICE, NOTION_TOKEN: TOKEN, MIRROR_MAX_OPS: '1' };
  const logs = []; return { fx, f, env, writes, seen, logs, log: (m) => logs.push(m) };
}
const go = (w, extra = {}) => run({ env: { ...w.env, ...extra }, fetchImpl: w.f, log: w.log, sleep: async () => {} });

test('runner mirrors everything (looping through bounded batches) and records a status doc for the app badge', async () => {
  const w = world(); const r = await go(w);
  assert.equal(r.code, 0); assert.equal(w.fx.rows().length, 2);
  const st = w.writes.at(-1); assert.equal(st.path, 'meta/notionSync'); assert.equal(st.user_id, 'u1');
  assert.equal(st.data.ok, true); assert.equal(st.data.counts.create, 2); assert.equal(st.data.items, 2); assert.ok(st.data.rounds >= 2, 'maxOps=1 forces several rounds'); assert.match(st.data.url, /^https:\/\/www\.notion\.so\//);
  const n = w.writes.length; const again = await go(w); assert.equal(again.status.counts.create, 0); assert.equal(w.fx.rows().length, 2, 'idempotent');
  assert.equal(w.writes.length, n, 'an unchanged, healthy run does not rewrite the status doc (it would sync to every device)');
});

test('runner never prints or stores secrets, and a Notion failure is recorded (redacted) with a failing exit code', async () => {
  const w = world({ notionFails: true }); const r = await go(w);
  assert.equal(r.code, 1); const st = w.writes.at(-1).data; assert.equal(st.ok, false); assert.ok(st.error.length > 0);
  const blob = JSON.stringify([w.logs, w.writes]); assert.ok(!blob.includes(TOKEN) && !blob.includes(SERVICE));
  const ok = world(); await go(ok); assert.ok(!JSON.stringify([ok.logs, ok.writes]).includes(TOKEN));
});

test('dry mode writes nothing anywhere; missing secrets or several users stop with a clear message', async () => {
  const w = world(); const r = await go(w, { MODE: 'dry' });
  assert.equal(r.code, 0); assert.equal(w.fx.writes().length, 0); assert.equal(w.writes.length, 0); assert.equal(r.status.counts.create, 2);
  const m = world(); assert.equal((await run({ env: { SUPABASE_URL: 'x' }, fetchImpl: m.f, log: m.log })).code, 2); assert.match(m.logs[0], /NOTION_TOKEN/);
  const many = world({ users: [{ id: 'u1' }, { id: 'u2' }] }); assert.equal((await go(many)).code, 2); assert.match(many.logs[0], /LG_USER_ID/);
});

test('the workflow runs on a schedule and on demand, uses only repo secrets, and never echoes them', () => {
  const y = readFileSync('.github/workflows/notion-mirror.yml', 'utf8');
  assert.match(y, /cron: '\*\/15 \* \* \* \*'/); assert.match(y, /workflow_dispatch/); assert.match(y, /secrets\.NOTION_TOKEN/);
  assert.ok(!/secret_[A-Za-z0-9]{20,}|ntn_[A-Za-z0-9]{20,}/.test(y)); assert.ok(!/echo .*NOTION_TOKEN/.test(y));
});
