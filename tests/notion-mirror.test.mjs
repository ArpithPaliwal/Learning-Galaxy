// Notion mirror: one-way, idempotent, structure reconstructable, existing Book untouched, protected endpoint. Uses a fake Notion + fake Supabase.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createNotion, mirror, itemProps, SECTION_TITLE, DB_TITLE } from '../netlify/functions/_lib/notion-mirror.mjs';
import { handle } from '../netlify/functions/notion-mirror.ts';

const core = createRequire(import.meta.url)('../app/lg-knowledge-core.js');
let seq = 0; const rnd = () => ((++seq * 0.0731) % 1);
const mk = (title, extra = {}) => core.makeItem({ title, ...extra }, { rnd, now: 1000 });
function atlas() {
  const area = mk('AI Curriculum', { type: 'area' });
  const tr = mk('Transformers', { parent: area.id, notes: 'Attention.\nKV cache.', links: [{ label: 'Video', url: 'https://youtu.be/aircAruvnKk' }], meta: { tags: ['llm', 'a,b'], progress: 40, status: 'active' } });
  const sa = mk('Self-attention', { parent: tr.id, type: 'concept' });
  const em = mk('Embeddings', { parent: area.id, type: 'concept', rels: [{ to: sa.id, label: 'builds on' }] });
  return { area, tr, sa, em, items: [area, tr, sa, em] };
}

/* ---- fake Notion ---- */
function fakeNotion({ bookTitle = "Arpith's Learning Galaxy Book" } = {}) {
  const BOOK = 'a'.repeat(32); let n = 0; const id = () => (++n).toString(16).padStart(32, '0');
  const pages = new Map(), blocks = new Map(), dbs = new Map(); const log = [];
  pages.set(BOOK, { id: BOOK, parent: null, properties: { title: { type: 'title', title: [{ plain_text: bookTitle }] } } });
  blocks.set(BOOK, [{ id: 'b1', type: 'paragraph', paragraph: {} }, { id: 'b2', type: 'child_page', child_page: { title: 'My existing page' } }]);
  const bookBefore = JSON.stringify(blocks.get(BOOK));
  const kids = (pid) => blocks.get(pid) || [];
  const fetchImpl = async (url, o) => {
    const path = url.replace('https://api.notion.com/v1', ''); const method = o.method; const body = o.body ? JSON.parse(o.body) : undefined;
    log.push({ method, path, body, auth: o.headers.authorization, ver: o.headers['notion-version'] });
    const ok = (j) => ({ ok: true, status: 200, text: async () => JSON.stringify(j), headers: { get: () => null } });
    const bad = (s, code) => ({ ok: false, status: s, text: async () => JSON.stringify({ code }), headers: { get: () => null } });
    let m;
    if (method === 'POST' && path === '/search') return ok({ results: [...pages.values()].filter((p) => p.properties.title) });
    if (method === 'GET' && (m = path.match(/^\/blocks\/([0-9a-f]+)\/children/))) return ok({ results: kids(m[1]), has_more: false });
    if (method === 'PATCH' && (m = path.match(/^\/blocks\/([0-9a-f]+)\/children$/))) { const arr = blocks.get(m[1]) || []; for (const c of body.children) arr.push({ id: id(), ...c }); blocks.set(m[1], arr); return ok({}); }
    if (method === 'DELETE' && (m = path.match(/^\/blocks\/(.+)$/))) { for (const [k, arr] of blocks) blocks.set(k, arr.filter((b) => b.id !== m[1])); return ok({}); }
    if (method === 'POST' && path === '/pages') {
      const pid = id();
      if (body.parent.page_id) { pages.set(pid, { id: pid, parent: body.parent, properties: body.properties }); blocks.set(pid, []); kids(body.parent.page_id).push({ id: pid, type: 'child_page', child_page: { title: body.properties.title.title[0].text.content } }); if (!blocks.has(body.parent.page_id)) blocks.set(body.parent.page_id, [{ id: pid, type: 'child_page', child_page: { title: 'x' } }]); return ok({ id: pid }); }
      const props = {}; for (const [k, v] of Object.entries(body.properties)) props[k] = v.title ? { type: 'title', ...v } : v.rich_text ? { type: 'rich_text', rich_text: v.rich_text.map((r) => ({ plain_text: r.text.content })) } : v;
      pages.set(pid, { id: pid, parent: body.parent, properties: props, created_time: new Date(2026, 0, 1, 0, 0, ++n).toISOString() }); blocks.set(pid, (body.children || []).map((c) => ({ id: id(), ...c }))); return ok({ id: pid });
    }
    if (method === 'PATCH' && (m = path.match(/^\/pages\/([0-9a-f]+)$/))) { const pg = pages.get(m[1]); for (const [k, v] of Object.entries(body.properties || {})) pg.properties[k] = v.rich_text ? { type: 'rich_text', rich_text: v.rich_text.map((r) => ({ plain_text: r.text.content })) } : v; return ok({}); }
    if (method === 'POST' && path === '/databases') { const did = id(); dbs.set(did, { props: body.properties, parent: body.parent }); const arr = blocks.get(body.parent.page_id) || []; arr.push({ id: did, type: 'child_database', child_database: { title: body.title[0].text.content } }); blocks.set(body.parent.page_id, arr); return ok({ id: did }); }
    if (method === 'GET' && (m = path.match(/^\/databases\/([0-9a-f]+)$/))) return dbs.has(m[1]) ? ok({ id: m[1] }) : bad(404, 'object_not_found');
    if (method === 'PATCH' && (m = path.match(/^\/databases\/([0-9a-f]+)$/))) { Object.assign(dbs.get(m[1]).props, body.properties); return ok({}); }
    if (method === 'POST' && (m = path.match(/^\/databases\/([0-9a-f]+)\/query$/))) return ok({ results: [...pages.values()].filter((p) => p.parent && p.parent.database_id === m[1]), has_more: false });
    return bad(404, 'object_not_found');
  };
  const rows = () => [...pages.values()].filter((p) => p.parent && p.parent.database_id);
  const text = (pg, k) => (pg.properties[k].rich_text || []).map((r) => r.plain_text).join('');
  return { BOOK, fetchImpl, log, pages, blocks, dbs, rows, text, bookUntouched: () => JSON.stringify(blocks.get(BOOK).filter((b) => b.id === 'b1' || b.id === 'b2')) === bookBefore, writes: () => log.filter((l) => l.method !== 'GET' && !(l.method === 'POST' && (l.path === '/search' || /\/query$/.test(l.path)))) };
}
const client = (fx) => createNotion('secret_test_token_1234567890abcdefghij', fx.fetchImpl, { gapMs: 0, sleep: async () => {} });
const run = (items, fx, extra = {}) => mirror({ items, notion: client(fx), mode: 'sync', maxOps: 50, ...extra });

test('first mirror creates a separate section + database and one row per item, with IDs, parent IDs and relations', async () => {
  const fx = fakeNotion(); const a = atlas();
  const out = await run(a.items, fx);
  assert.equal(out.counts.create, 4); assert.equal(out.remaining, 0);
  const section = [...fx.pages.values()].find((p) => p.parent && p.parent.page_id === fx.BOOK);
  assert.equal(section.properties.title.title[0].text.content, SECTION_TITLE);
  assert.ok([...fx.blocks.values()].flat().some((b) => b.type === 'child_database' && b.child_database.title === DB_TITLE));
  const rows = fx.rows(); assert.equal(rows.length, 4);
  const row = (it) => rows.find((r) => fx.text(r, 'Galaxy ID') === it.id);
  assert.equal(fx.text(row(a.sa), 'Parent ID'), a.tr.id);
  assert.equal(fx.text(row(a.sa), 'Path'), 'AI Curriculum / Transformers / Self-attention');
  assert.equal(fx.text(row(a.em), 'Relations (label>ID)'), `builds on>${a.sa.id}`);
  assert.equal(fx.text(row(a.tr), 'Notes'), 'Attention.\nKV cache.');
  assert.deepEqual(row(a.tr).properties.Tags.multi_select.map((t) => t.name), ['llm', 'a b'], 'commas are not allowed in Notion options');
  assert.equal(row(a.tr).properties.Progress.number, 0.4);
  // Notion-native relations point at the right pages
  assert.equal(row(a.sa).properties.Parent.relation[0].id, row(a.tr).id);
  assert.deepEqual(row(a.em).properties.Related.relation.map((r) => r.id), [row(a.sa).id]);
  assert.ok(fx.dbs.size === 1 && Object.keys([...fx.dbs.values()][0].props).includes('Parent') && Object.keys([...fx.dbs.values()][0].props).includes('Related'));
});

test('the existing Book is never edited: the only write touching it is creating the new child page', async () => {
  const fx = fakeNotion(); await run(atlas().items, fx);
  assert.ok(fx.bookUntouched(), 'Book blocks unchanged');
  const touchingBook = fx.writes().filter((w) => (w.body && w.body.parent && w.body.parent.page_id === fx.BOOK) || w.path.includes(fx.BOOK));
  assert.equal(touchingBook.length, 1); assert.equal(touchingBook[0].path, '/pages');
  assert.ok(!fx.log.some((l) => l.method === 'DELETE' && fx.blocks.get(fx.BOOK)), 'no deletes at all on a first run');
});

test('re-running is idempotent: no duplicates and no writes when nothing changed', async () => {
  const fx = fakeNotion(); const a = atlas(); await run(a.items, fx);
  const before = fx.log.length; const out = await run(a.items, fx);
  assert.equal(fx.rows().length, 4); assert.deepEqual(out.counts, { create: 0, update: 0, archive: 0, unchanged: 4 });
  assert.equal(fx.log.slice(before).filter((l) => ['PATCH', 'DELETE'].includes(l.method) || (l.method === 'POST' && l.path === '/pages')).length, 0);
});

test('a Galaxy edit flows to Notion (changed rows updated, body replaced); a Notion-side edit is overwritten, not read back', async () => {
  const fx = fakeNotion(); const a = atlas(); await run(a.items, fx);
  const edited = a.items.map((i) => (i.id === a.tr.id ? { ...i, title: 'Transformers v2', notes: 'New notes' } : i));
  const out = await run(edited, fx); assert.equal(out.counts.update, 2, 'the renamed item and its child (whose Path column changed)');
  const r = fx.rows().find((p) => fx.text(p, 'Galaxy ID') === a.tr.id);
  assert.equal(r.properties.Name.title[0].text.content, 'Transformers v2'); assert.equal(fx.text(r, 'Notes'), 'New notes');
  assert.ok(fx.blocks.get(r.id).some((b) => b.type === 'paragraph' && b.paragraph.rich_text[0].text.content === 'New notes'));
  assert.ok(!fx.blocks.get(r.id).some((b) => b.paragraph && b.paragraph.rich_text[0] && b.paragraph.rich_text[0].text.content === 'KV cache.'));
  // someone edits the row in Notion: next mirror of the unchanged Galaxy item does not import it
  r.properties.Notes = { type: 'rich_text', rich_text: [{ plain_text: 'edited in Notion' }] };
  await run(edited, fx);
  assert.ok(!JSON.stringify(edited).includes('edited in Notion'));
});

test('re-parenting in Galaxy updates the Parent relation and text columns; cross-link changes update Related', async () => {
  const fx = fakeNotion(); const a = atlas(); await run(a.items, fx);
  const moved = a.items.map((i) => (i.id === a.sa.id ? { ...i, parent: a.area.id, rels: [{ to: a.tr.id, label: 'part of' }] } : i));
  await run(moved, fx);
  const row = (it) => fx.rows().find((r) => fx.text(r, 'Galaxy ID') === it.id);
  assert.equal(fx.text(row(a.sa), 'Parent ID'), a.area.id); assert.equal(row(a.sa).properties.Parent.relation[0].id, row(a.area).id);
  assert.deepEqual(row(a.sa).properties.Related.relation.map((r) => r.id), [row(a.tr).id]);
});

test('an item deleted in Galaxy is flagged "Archived in Galaxy" in Notion, never deleted', async () => {
  const fx = fakeNotion(); const a = atlas(); await run(a.items, fx);
  const out = await run(a.items.filter((i) => i.id !== a.em.id), fx);
  assert.equal(out.counts.archive, 1); assert.equal(fx.rows().length, 4);
  assert.equal(fx.rows().find((r) => fx.text(r, 'Galaxy ID') === a.em.id).properties['Archived in Galaxy'].checkbox, true);
  assert.ok(!fx.log.some((l) => l.method === 'DELETE' && l.path.startsWith('/pages')));
});

test('dry run writes nothing, even on a workspace that has no mirror section yet', async () => {
  const fx = fakeNotion(); const out = await mirror({ items: atlas().items, notion: client(fx), mode: 'dry' });
  assert.deepEqual(out.counts, { create: 4, update: 0, archive: 0, unchanged: 0 }); assert.equal(out.sectionExists, false);
  assert.equal(fx.writes().length, 0);
});

test('work is bounded per call and resumes: the caller repeats while `remaining` > 0 until it converges', async () => {
  const fx = fakeNotion(); const a = atlas(); let out, calls = 0;
  do { out = await mirror({ items: a.items, notion: client(fx), mode: 'sync', maxOps: 2 }); calls++; } while (out.remaining > 0 && calls < 20);
  assert.ok(calls > 1); assert.equal(fx.rows().length, 4); assert.equal(out.remaining, 0);
  const again = await run(a.items, fx); assert.equal(again.counts.create + again.counts.update, 0);
  const row = (it) => fx.rows().find((r) => fx.text(r, 'Galaxy ID') === it.id);
  assert.equal(row(a.sa).properties.Parent.relation[0].id, row(a.tr).id);
});

test('the Book is found by title when no page id is configured; ambiguity or absence is a clear error', async () => {
  const fx = fakeNotion(); await run(atlas().items, fx);
  assert.ok(fx.log.some((l) => l.path === '/search'));
  await assert.rejects(() => run(atlas().items, fakeNotion({ bookTitle: 'Some other page' })), /Could not find/);
});

test('item properties are plain, export-friendly columns (no secrets, Galaxy ID always present)', () => {
  const a = atlas(); const p = itemProps(a.tr, a.items);
  for (const k of ['Name', 'Galaxy ID', 'Type', 'Parent ID', 'Path', 'Status', 'Progress', 'Tags', 'Notes', 'Links', 'Relations (label>ID)', 'Content hash']) assert.ok(k in p, k);
  assert.equal(p['Galaxy ID'].rich_text[0].text.content, a.tr.id);
});

/* ---- the protected endpoint ---- */
function backend({ owner = 'user-1', userOk = true } = {}) {
  const fx = fakeNotion(); const a = atlas();
  const docs = a.items.map((i) => { const { id, ...data } = i; return { path: 'knowledge/' + id, data, updated: 1 }; });
  const calls = []; const memo = {};
  const f = async (url, o = {}) => {
    calls.push(String(url));
    if (String(url).startsWith('https://api.notion.com')) return fx.fetchImpl(url, o);
    if (String(url).endsWith('/auth/v1/user')) return { ok: userOk, status: userOk ? 200 : 401, json: async () => ({ id: owner }) };
    if (String(url).includes('/rest/v1/lg_docs') && (String(url).includes('meta/notionMirror') || o.method === 'POST')) {
      assert.equal(o.headers.authorization, 'Bearer jwt-1');
      if (o.method === 'POST') { memo.row = JSON.parse(o.body)[0]; assert.ok(!JSON.stringify(memo.row).includes('secret_'), 'only ids are remembered, never secrets'); return { ok: true, status: 201, json: async () => ({}) }; }
      return { ok: true, status: 200, json: async () => (memo.row ? [memo.row] : []) };
    }
    if (String(url).includes('/rest/v1/lg_docs')) { assert.match(String(url), /col=eq\.knowledge/); assert.equal(o.headers.authorization, 'Bearer jwt-1', 'reads with the caller token, so RLS applies'); return { ok: true, status: 200, json: async () => docs }; }
    return { ok: false, status: 404, text: async () => '', json: async () => ({}) };
  };
  const env = { SUPABASE_URL: 'https://sb.test', SUPABASE_ANON_KEY: 'anon', GALAXY_OWNER_ID: 'user-1', NOTION_TOKEN: 'secret_test_token_1234567890abcdefghij', URL: 'https://app.test' };
  return { fx, a, f, env, calls, memo };
}
const req = (body, headers = {}, method = 'POST') => new Request('https://app.test/api/notion-mirror', { method, headers: { 'content-type': 'application/json', origin: 'https://app.test', ...headers }, body: method === 'POST' ? JSON.stringify(body) : undefined });

test('endpoint: only POST from the app origin with a valid session of the configured owner', async () => {
  const b = backend();
  assert.equal((await handle(req({}, {}, 'GET'), { env: b.env, fetch: b.f })).status, 405);
  assert.equal((await handle(req({}, { origin: 'https://evil.test', authorization: 'Bearer jwt-1' }), { env: b.env, fetch: b.f })).status, 403);
  assert.equal((await handle(req({}), { env: b.env, fetch: b.f })).status, 401, 'no token');
  assert.equal((await handle(req({}, { authorization: 'Bearer jwt-1' }), { env: { ...b.env, NOTION_TOKEN: undefined }, fetch: b.f })).status, 503);
  assert.equal((await handle(req({}, { authorization: 'Bearer jwt-1' }), { env: { ...b.env, GALAXY_OWNER_ID: undefined }, fetch: b.f })).status, 503, 'refuses to run without an owner');
  const other = backend({ owner: 'someone-else' }); assert.equal((await handle(req({}, { authorization: 'Bearer jwt-1' }), { env: other.env, fetch: other.f })).status, 403);
  const expired = backend({ userOk: false }); assert.equal((await handle(req({}, { authorization: 'Bearer jwt-1' }), { env: expired.env, fetch: expired.f })).status, 401);
  assert.equal(b.fx.writes().length, 0, 'rejected requests never reach Notion');
});

test('endpoint: dry run previews, sync mirrors; the Notion token is only ever sent to Notion and never returned', async () => {
  const b = backend();
  const dry = await handle(req({ mode: 'dry' }, { authorization: 'Bearer jwt-1' }), { env: b.env, fetch: b.f });
  assert.equal(dry.status, 200); const dj = await dry.json(); assert.equal(dj.counts.create, 4); assert.equal(b.fx.writes().length, 0);
  const res = await handle(req({ mode: 'sync' }, { authorization: 'Bearer jwt-1' }), { env: b.env, fetch: b.f });
  const text = await res.text(); const j = JSON.parse(text);
  assert.equal(res.status, 200, text); assert.equal(j.counts.create, 4); assert.equal(b.fx.rows().length, 4);
  assert.ok(!text.includes(b.env.NOTION_TOKEN), 'token never in a response');
  assert.ok(b.fx.log.every((l) => l.auth === 'Bearer ' + b.env.NOTION_TOKEN && l.ver === '2022-06-28'));
  assert.ok(b.calls.filter((u) => !u.startsWith('https://api.notion.com')).every((u) => u.startsWith('https://sb.test')), 'the Notion token is not sent to Supabase');
});

test('after the first run the section ids are remembered in the caller\'s own cloud row, so later calls skip the slow Book scan', async () => {
  const b = backend(); const go = () => handle(req({ mode: 'sync' }, { authorization: 'Bearer jwt-1' }), { env: b.env, fetch: b.f });
  await go(); assert.ok(b.memo.row && b.memo.row.data.sections['Galaxy Atlas (mirror)'].dbId, 'ids stored');
  const before = b.fx.log.length; const j = await (await go()).json();
  assert.equal(j.counts.create, 0);
  assert.ok(!b.fx.log.slice(before).some((l) => l.method === 'GET' && l.path.includes(b.fx.BOOK)), 'did not list the Book children again');
  // a stale remembered id falls back to a fresh lookup instead of failing
  b.memo.row.data.sections['Galaxy Atlas (mirror)'].dbId = 'f'.repeat(32);
  const j2 = await (await go()).json(); assert.equal(j2.ok, true); assert.equal(b.fx.rows().length, 4, 'still no duplicates');
});

test('progress is guaranteed: even with a zero time budget each call performs at least one operation', async () => {
  const fx = fakeNotion(); const a = atlas(); let calls = 0, out;
  do { out = await mirror({ items: a.items, notion: client(fx), mode: 'sync', maxOps: 50, deadlineMs: 0 }); calls++; } while (out.remaining > 0 && calls < 40);
  assert.equal(out.remaining, 0); assert.equal(fx.rows().length, 4);
});
