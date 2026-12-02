// Knowledge system: creation, nesting, cross-links, search, editing, import/export, offline changes and sync.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const K = createRequire(import.meta.url)('../app/lg-knowledge-core.js');

/* ---- tiny builders ---- */
let n = 0; const rnd = () => ((++n * 0.123456789) % 1);
const mk = (title, extra = {}) => K.makeItem({ title, ...extra }, { rnd, now: 1000 });
function world() {
  const area = mk('AI Curriculum', { type: 'area' });
  const tr = mk('Transformers', { parent: area.id, notes: 'Attention is all you need. KV cache cost.' });
  const sa = mk('Self-attention', { parent: tr.id, type: 'concept', meta: { tags: ['llm'] } });
  const emb = mk('Embeddings', { parent: area.id, type: 'concept', meta: { tags: ['llm'] }, notes: 'Dense vectors for retrieval' });
  const rag = mk('RAG', { parent: area.id, notes: 'retrieval augmented generation uses embeddings' });
  return { area, tr, sa, emb, rag, items: [area, tr, sa, emb, rag] };
}
const apply = (items, patches) => items.map((i) => { const p = patches.find((x) => x.id === i.id); return p ? { ...i, ...p.patch } : i; });

/* ---- creation + stable ids ---- */
test('items get stable, valid, unique ids and carry title/type/notes/links/meta', () => {
  const a = mk('Same title'), b = mk('Same title');
  assert.match(a.id, K.ID_RE); assert.notEqual(a.id, b.id);
  assert.ok(a.id.startsWith('k-same-title-'));
  const it = K.makeItem({ title: 'T', type: 'bogus', links: [{ label: 'ok', url: 'https://x.dev/a' }, { label: 'bad', url: 'javascript:alert(1)' }], meta: { progress: 900, status: 'weird', tags: [' a ', ''] } });
  assert.equal(it.type, 'topic'); assert.equal(it.links.length, 1); assert.equal(it.meta.progress, 100); assert.equal(it.meta.status, 'idea'); assert.deepEqual(it.meta.tags, ['a']);
  assert.throws(() => K.makeItem({ id: 'has space', title: 'x' }));
});

test('editing keeps unknown fields and a pointer to an existing topic; never invents progress', () => {
  const it = K.normalize({ title: 'X', topicRef: 'topic-1', futureField: { a: 1 } }, 'k-x-1');
  assert.equal(it.topicRef, 'topic-1'); assert.deepEqual(it.extra.futureField, { a: 1 });
  assert.equal(it.meta.progress, 0);
});

/* ---- nesting ---- */
test('one place in the hierarchy: children, path, descendants, sibling order', () => {
  const w = world();
  assert.deepEqual(K.childrenOf(w.items, null).map((i) => i.id), [w.area.id]);
  assert.equal(K.childrenOf(w.items, w.area.id).length, 3);
  assert.deepEqual(K.pathOf(w.items, w.sa.id).map((i) => i.title), ['AI Curriculum', 'Transformers', 'Self-attention']);
  assert.deepEqual([...K.descendantIds(w.items, w.area.id)].sort(), [w.tr.id, w.sa.id, w.emb.id, w.rag.id].sort());
});

test('moving re-parents, renumbers siblings, and refuses cycles and self-parenting', () => {
  const w = world();
  assert.equal(K.canMove(w.items, w.tr.id, w.sa.id).ok, false, 'into own descendant');
  assert.equal(K.canMove(w.items, w.tr.id, w.tr.id).ok, false, 'into itself');
  assert.throws(() => K.moveItem(w.items, w.area.id, w.sa.id));
  const moved = apply(w.items, K.moveItem(w.items, w.rag.id, w.tr.id, 0));
  assert.equal(moved.find((i) => i.id === w.rag.id).parent, w.tr.id);
  assert.deepEqual(K.childrenOf(moved, w.tr.id).map((i) => i.id), [w.rag.id, w.sa.id]);
  const top = apply(moved, K.moveItem(moved, w.rag.id, null));
  assert.equal(K.childrenOf(top, null).length, 2);
  assert.deepEqual(K.health(moved), []);
});

test('an item whose parent has not synced yet shows at top level and is reported, not edited', () => {
  const orphan = mk('Child first', { parent: 'k-parent-not-here' });
  assert.deepEqual(K.childrenOf([orphan], null).map((i) => i.id), [orphan.id]);
  assert.equal(K.health([orphan])[0].kind, 'missing-parent');
  assert.equal(orphan.parent, 'k-parent-not-here');
});

test('deleting an item moves its children up and removes links to it, keeping everything else', () => {
  const w = world(); const items = apply(w.items, K.addRelation(w.items, w.rag.id, w.tr.id, 'applied in'));
  const patches = K.deletionPatches(items, w.tr.id);
  const after = apply(items, patches).filter((i) => i.id !== w.tr.id);
  assert.equal(after.find((i) => i.id === w.sa.id).parent, w.area.id);
  assert.equal(after.find((i) => i.id === w.rag.id).rels.length, 0);
  assert.deepEqual(K.health(after), []);
  assert.equal(after.length, 4);
});

/* ---- cross-links ---- */
test('labelled cross-links: many per item, directional, optional mutual, deduped, with backlinks', () => {
  const w = world();
  let items = apply(w.items, K.addRelation(w.items, w.sa.id, w.emb.id, 'prerequisite for'));
  items = apply(items, K.addRelation(items, w.sa.id, w.rag.id, 'see also', { mutual: true }));
  items = apply(items, K.addRelation(items, w.sa.id, w.emb.id, 'prerequisite for')); // duplicate: no-op
  assert.equal(items.find((i) => i.id === w.sa.id).rels.length, 2);
  assert.deepEqual(K.incoming(items, w.emb.id), [{ from: w.sa.id, label: 'prerequisite for' }]);
  assert.equal(items.find((i) => i.id === w.rag.id).rels[0].to, w.sa.id, 'mutual link written on the other side');
  assert.throws(() => K.addRelation(items, w.sa.id, w.sa.id, 'x'), /itself/);
  assert.throws(() => K.addRelation(items, w.sa.id, w.emb.id, '  '), /label/);
  assert.throws(() => K.addRelation(items, w.sa.id, 'nope', 'x'));
  const removed = apply(items, K.removeRelation(items, w.sa.id, w.emb.id));
  assert.equal(removed.find((i) => i.id === w.sa.id).rels.length, 1);
  assert.equal(K.relationCount(items, w.emb.id), 1);
  // hierarchy and links are independent: linking never changes the parent
  assert.equal(items.find((i) => i.id === w.sa.id).parent, w.tr.id);
});

/* ---- search ---- */
test('search covers titles and notes; every word must match; title hits rank first', () => {
  const w = world();
  const r = K.search(w.items, 'attention');
  assert.deepEqual(r.map((x) => x.id), [w.sa.id, w.tr.id]); // title hit (Self-attention) before note hit (Transformers)
  assert.equal(r[0].titleHit, true); assert.equal(r[1].noteHit, true); assert.match(r[1].snippet, /Attention/);
  assert.deepEqual(K.search(w.items, 'retrieval embeddings').map((x) => x.id), [w.emb.id, w.rag.id]); // both words present in both; title hit first
  assert.deepEqual(K.search(w.items, 'retrieval augmented').map((x) => x.id), [w.rag.id]);
  assert.deepEqual(K.search(w.items, 'attention zebra'), []);
  assert.deepEqual(K.search(w.items, '   '), []);
  assert.deepEqual(K.search(w.items, 'llm').map((x) => x.id).sort(), [w.emb.id, w.sa.id].sort(), 'tags are searchable');
});

test('related suggestions explain why (link, parent, sibling, shared tag, shared word)', () => {
  const w = world(); const items = apply(w.items, K.addRelation(w.items, w.sa.id, w.emb.id, 'prerequisite for'));
  const rel = K.related(items, [w.sa.id]);
  assert.ok(rel.find((r) => r.id === w.emb.id).why.some((s) => /prerequisite for/.test(s)));
  assert.ok(rel.some((r) => r.id === w.tr.id), 'parent suggested');
  assert.ok(!rel.some((r) => r.id === w.sa.id), 'the hit itself is not suggested');
});

/* ---- links / previews ---- */
test('link classification: youtube, instagram, generic; URLs found in notes', () => {
  assert.equal(K.linkKind('https://www.youtube.com/watch?v=aircAruvnKk').thumb, 'https://i.ytimg.com/vi/aircAruvnKk/hqdefault.jpg');
  assert.equal(K.linkKind('https://youtu.be/aircAruvnKk').kind, 'youtube');
  assert.equal(K.linkKind('https://www.instagram.com/reel/Cxyz123/').embed, 'https://www.instagram.com/reel/Cxyz123/embed');
  assert.equal(K.linkKind('https://www.instagram.com/instagram/').profile, true);
  assert.deepEqual(K.linkKind('https://arxiv.org/abs/1706.03762'), { kind: 'web', name: 'arxiv.org' });
  assert.deepEqual(K.urlsIn('see https://a.dev/x, and (https://b.dev/y). also https://a.dev/x'), ['https://a.dev/x', 'https://b.dev/y']);
});

/* ---- export / backup / import ---- */
test('JSON backup round-trips every item; CSV and Markdown carry IDs, parent IDs and relations', () => {
  const w = world(); const items = apply(w.items, K.addRelation(w.items, w.sa.id, w.emb.id, 'prerequisite for'));
  const back = K.parseBackup(K.toBackup(items));
  assert.equal(back.errors.length, 0); assert.equal(back.items.length, items.length);
  assert.deepEqual(back.items.find((i) => i.id === w.sa.id).rels, [{ to: w.emb.id, label: 'prerequisite for' }]);
  const csv = K.toCSV(items); const lines = csv.split('\n');
  assert.match(lines[0], /Galaxy ID.*Parent Galaxy ID.*Relations/);
  assert.ok(csv.includes(`"${w.sa.id}","concept","${w.tr.id}"`)); assert.ok(csv.includes(`prerequisite for>${w.emb.id}`));
  const md = K.toMarkdown(items);
  assert.ok(md.includes(`\`${w.tr.id}\``) && md.includes(`⇄ prerequisite for → Embeddings \`${w.emb.id}\``));
  assert.deepEqual(K.parseBackup('{oops').errors, ['not valid JSON']);
  assert.equal(K.parseBackup(JSON.stringify({ items: [{ title: 'no id' }] })).errors.length, 1);
});

test('import is non-destructive: new items created, newer wins but the replaced copy is kept, older is skipped', () => {
  const w = world();
  const local = { ...w.tr, updated: '2026-01-02T00:00:00.000Z' };
  const incNewer = { ...w.tr, title: 'Transformers (edited elsewhere)', updated: '2026-02-01T00:00:00.000Z' };
  const incOlder = { ...w.emb, title: 'Old embeddings', updated: '2025-01-01T00:00:00.000Z' };
  const brandNew = mk('Brand new');
  const plan = K.mergeImport([local, { ...w.emb, updated: '2026-01-01T00:00:00.000Z' }], [incNewer, incOlder, brandNew, { ...w.emb, updated: '2026-01-01T00:00:00.000Z' }], { rnd });
  assert.deepEqual(plan.create.map((i) => i.id), [brandNew.id]);
  assert.deepEqual(plan.update.map((i) => i.id), [w.tr.id]);
  assert.equal(plan.keep.length, 1); assert.match(plan.keep[0].title, /^\(previous\) Transformers/); assert.notEqual(plan.keep[0].id, w.tr.id);
  assert.ok(plan.skipped.some((s) => s.id === w.emb.id));
});

/* ---- store + cloud sync (two devices through a fake Supabase), offline changes ---- */
function fakeSupabase() {
  const rows = new Map(); let clock = 0;
  const ts = () => new Date(Date.UTC(2026, 0, 1) + ++clock * 1000).toISOString();
  return { rows, fetch: async (url, o = {}) => {
    const u = new URL(url);
    if (!u.pathname.startsWith('/rest/v1/lg_docs')) return { ok: false, status: 404, text: async () => 'nope', json: async () => ({}) };
    assert.match(o.headers.authorization, /^Bearer tok-/);
    if ((o.method || 'GET') === 'POST') {
      for (const r of JSON.parse(o.body)) { const old = rows.get(r.path); if (old && r.updated < old.updated) continue; rows.set(r.path, { ...r, server_ts: ts() }); }
      return { ok: true, status: 201, text: async () => '', json: async () => null };
    }
    const gt = decodeURIComponent((u.search.match(/server_ts=gt\.([^&]+)/) || [])[1] || '');
    const out = [...rows.values()].filter((r) => r.server_ts > gt).sort((a, b) => a.server_ts.localeCompare(b.server_ts));
    return { ok: true, status: 200, text: async () => JSON.stringify(out), json: async () => out };
  } };
}
function device(sb, name) {
  const ls = new Map();
  const win = {
    LG_CONFIG: { repo: 'me/repo', supabaseUrl: 'https://sb.test', supabaseAnonKey: 'anon' },
    localStorage: { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) },
    location: { hash: '', pathname: '/', search: '', origin: 'https://app.test', protocol: 'https:', host: 'app.test' },
    history: { replaceState() {} }, navigator: { onLine: true },
    document: { addEventListener() {}, visibilityState: 'visible', documentElement: { getAttribute: () => 'dark' } },
    addEventListener() {}, open() {}, fetch: sb.fetch, setTimeout: (f, ms) => setTimeout(f, Math.min(ms, 5)), clearTimeout, setInterval: () => 0,
    structuredClone, EventTarget, CustomEvent: globalThis.CustomEvent || class extends Event { constructor(t, o) { super(t); this.detail = o && o.detail; } },
    TextDecoder, Blob, URL, URLSearchParams, FileReader: class {}, console, Promise, JSON, Math, Date, Object, Array, String, Number, Error,
  };
  win.window = win;
  win.localStorage.setItem('lg.app.sb.session', JSON.stringify({ access_token: 'tok-' + name, refresh_token: 'r', expires_at: Date.now() + 3600e3, user: { id: 'user-1', email: 'me@x' } }));
  const ctx = vm.createContext(win);
  for (const f of ['app/lg-store.js', 'app/lg-runtime.js']) vm.runInContext(readFileSync(f, 'utf8'), ctx, { filename: f });
  return win.LG;
}
const listKnowledge = async (dev) => { const s = await dev.store.db.collection(K.COLLECTION).get(); return Array.from(s.docs, (d) => K.normalize(d.data(), d.id)); };
const writeItem = (dev, it) => { const { id, ...data } = it; return dev.store.db.doc(`${K.COLLECTION}/${id}`).set(data); };
const patchItem = (dev, id, patch) => dev.store.db.doc(`${K.COLLECTION}/${id}`).update(patch);

test('knowledge syncs phone ↔ PC with ids, hierarchy and links intact; existing topics are untouched', async () => {
  const sb = fakeSupabase(); const phone = device(sb, 'phone'), pc = device(sb, 'pc');
  await phone.store.ready; await pc.store.ready;
  await phone.store.db.doc('topics/t-existing').set({ title: 'My real topic', status: 'learning', notes: 'learner notes', srs: { due: '2026-12-01' } });
  const w = world(); for (const it of w.items) await writeItem(phone, it);
  await patchItem(phone, w.sa.id, { rels: [{ to: w.emb.id, label: 'prerequisite for' }] });
  await phone.Sync.run(); await pc.Sync.run();
  const onPc = await listKnowledge(pc);
  assert.equal(onPc.length, 5);
  assert.deepEqual(onPc.find((i) => i.id === w.sa.id).rels, [{ to: w.emb.id, label: 'prerequisite for' }]);
  assert.equal(onPc.find((i) => i.id === w.sa.id).parent, w.tr.id);
  assert.deepEqual(pc.store.get('topics/t-existing'), { title: 'My real topic', status: 'learning', notes: 'learner notes', srs: { due: '2026-12-01' } });
  assert.equal(sb.rows.get(`knowledge/${w.sa.id}`).col, 'knowledge');
});

test('offline edits queue and upload later; edits from both devices converge (last writer wins per item)', async () => {
  const sb = fakeSupabase(); const phone = device(sb, 'phone'), pc = device(sb, 'pc');
  await phone.store.ready; await pc.store.ready;
  const w = world(); for (const it of w.items) await writeItem(pc, it);
  await pc.Sync.run(); await phone.Sync.run();
  // phone goes offline: rename + re-parent + new item + new link, all while nothing can upload
  phone.Sync.state.status = 'offline';
  await patchItem(phone, w.rag.id, { title: 'RAG (phone)', parent: w.tr.id });
  const created = mk('Captured offline', { parent: w.area.id }); await writeItem(phone, created);
  assert.ok(phone.store.dirty().length >= 2);
  assert.equal(sb.rows.has(`knowledge/${created.id}`), false, 'not uploaded yet');
  // meanwhile the PC edits a different item
  await patchItem(pc, w.emb.id, { notes: 'pc edit' }); await pc.Sync.run();
  await phone.Sync.run(); await pc.Sync.run(); await phone.Sync.run();
  assert.equal(phone.store.dirty().length, 0);
  const a = await listKnowledge(phone), b = await listKnowledge(pc);
  assert.equal(a.length, 6); assert.deepEqual(a.map((i) => i.id).sort(), b.map((i) => i.id).sort());
  assert.equal(b.find((i) => i.id === w.rag.id).title, 'RAG (phone)');
  assert.equal(a.find((i) => i.id === w.emb.id).notes, 'pc edit');
  assert.deepEqual(K.health(b), []);
  // a delete propagates as a tombstone
  await pc.store.db.doc(`knowledge/${created.id}`).delete(); await pc.Sync.run(); await phone.Sync.run();
  assert.equal((await listKnowledge(phone)).length, 5);
});

/* ---- suggestions, insights, starting from the Brain ---- */
test('suggested links: mentions in notes (either way) and shared tags; never existing links, parent or children', () => {
  const w = world();
  const items = w.items.map((i) => (i.id === w.rag.id ? { ...i, notes: 'RAG needs good Embeddings and chunking' } : i));
  const s = K.suggestLinks(items, w.rag.id);
  assert.deepEqual(s.map((x) => x.id), [w.emb.id]); assert.match(s[0].why, /mention/);
  assert.ok(K.suggestLinks(items, w.emb.id).some((x) => x.id === w.rag.id && /mentions this/.test(x.why)), 'reverse direction');
  const linked = apply(items, K.addRelation(items, w.rag.id, w.emb.id, 'depends on'));
  assert.deepEqual(K.suggestLinks(linked, w.rag.id), [], 'already linked');
  assert.ok(!K.suggestLinks(items, w.tr.id).some((x) => x.id === w.sa.id || x.id === w.area.id), 'children/parent are not suggested');
  const tagged = items.map((i) => (i.id === w.emb.id || i.id === w.tr.id ? { ...i, meta: { ...i.meta, tags: ['llm', 'nlp'] } } : i));
  assert.ok(K.suggestLinks(tagged, w.tr.id).some((x) => x.id === w.emb.id && /tags/.test(x.why)));
});

test('insights: orphans, hubs, due-for-review and inbox size', () => {
  const w = world(); const lone = mk('Lonely note', { type: 'note' }); const inbox = mk('Inbox', { meta: { inbox: true } }); const cap = mk('Captured', { parent: inbox.id });
  let items = [...w.items, lone, inbox, cap];
  items = apply(items, K.addRelation(items, w.sa.id, w.emb.id, 'a')); items = apply(items, K.addRelation(items, w.rag.id, w.emb.id, 'b'));
  const r = K.insights(items, 1000 + 8 * 864e5);
  assert.ok(r.orphans.includes(lone.id) && !r.orphans.includes(w.tr.id) && !r.orphans.includes(inbox.id));
  assert.equal(r.hubs[0].id, w.area.id); assert.equal(r.inbox, 1); assert.equal(r.total, items.length);
  assert.ok(r.due.includes(w.tr.id) && !r.due.includes(inbox.id), 'never-reviewed items become due after 7 days; the Inbox never does');
  assert.equal(K.insights(items, 1000).due.length, 0, 'nothing is due the moment it is created');
});

test('starting from the Brain is opt-in, idempotent and read-only: items point at topics (topicRef), prerequisites become links', () => {
  const cats = { 'deep-learning': { name: 'Deep learning' }, 'llm-apps': { name: 'LLM apps' } };
  const topics = { 'neural-nets-a1': { title: 'Neural networks', cat: 'deep-learning', status: 'learned', why: 'basics' }, 'transformers-b2': { title: 'Transformers', cat: 'deep-learning', status: 'learning', prereqs: ['neural-nets-a1'] }, 'rag-c3': { title: 'RAG', cat: 'nope', status: 'todo', prereqs: ['missing-id'] }, 'hid': { title: 'Hidden', hidden: true } };
  const frozen = JSON.stringify(topics);
  const plan = K.fromTopics(topics, cats, []);
  assert.equal(JSON.stringify(topics), frozen, 'topics are never modified');
  const by = Object.fromEntries(plan.map((i) => [i.id, i]));
  assert.equal(plan.filter((i) => i.type === 'area').length, 2); assert.equal(plan.filter((i) => i.type === 'topic').length, 3);
  assert.equal(by['k-topic-transformers-b2'].topicRef, 'transformers-b2'); assert.equal(by['k-topic-transformers-b2'].parent, 'k-cat-deep-learning');
  assert.equal(by['k-topic-rag-c3'].parent, null, 'unknown category → top level');
  assert.equal(by['k-topic-neural-nets-a1'].meta.status, 'done'); assert.equal(by['k-topic-neural-nets-a1'].meta.progress, 100);
  assert.deepEqual(by['k-topic-neural-nets-a1'].rels, [{ to: 'k-topic-transformers-b2', label: 'prerequisite for' }]);
  assert.equal(by['k-topic-rag-c3'].rels.length, 0, 'dangling prerequisites are dropped');
  assert.ok(plan.every((i) => K.ID_RE.test(i.id)) && K.health(plan).length === 0);
  assert.deepEqual(K.fromTopics(topics, cats, plan), [], 'running it again creates nothing');
});

test('colour coding: every mode yields #RRGGBB; custom colours are validated and fall back to the type colour', () => {
  const it = mk('Colour me', { type: 'concept', meta: { status: 'done', progress: 100, tags: ['llm'] } });
  for (const m of K.COLOR_MODES) assert.match(K.colorFor(it, m), /^#[0-9A-F]{6}$/, m);
  assert.equal(K.colorFor(it, 'type'), K.TYPE_COLORS.concept); assert.equal(K.colorFor(it, 'status'), K.STATUS_COLORS.done);
  assert.notEqual(K.colorFor({ ...it, meta: { ...it.meta, progress: 0 } }, 'progress'), K.colorFor(it, 'progress'));
  assert.equal(K.colorFor(it, 'custom'), K.TYPE_COLORS.concept, 'no own colour → type colour');
  const own = K.normalize({ ...it, meta: { ...it.meta, color: '#ff5c73' } }, it.id); assert.equal(own.meta.color, '#FF5C73'); assert.equal(K.colorFor(own, 'custom'), '#FF5C73');
  assert.equal(K.normalize({ ...it, meta: { ...it.meta, color: 'red;<script>' } }, it.id).meta.color, '', 'junk is dropped');
  assert.equal(K.colorFor(it, 'tag'), K.colorFor({ ...it, type: 'note' }, 'tag'), 'tag colour depends on the tag only');
  assert.equal(K.colorFor({ ...it, meta: { ...it.meta, tags: [] } }, 'tag'), K.TYPE_COLORS.note);
});

test('categories → subcategories: inferred from words, inherited from ancestors, overridable, colour families', () => {
  const root = mk('Interview prep', { type: 'area' }); const a = mk('Two pointers technique', { parent: root.id }); const b = mk('Design a URL shortener with load balancing', { parent: root.id });
  const c = mk('Self-attention', { parent: root.id }); const d = mk('RAG pipelines', { parent: root.id }); const e = mk('Neural networks'); const f = mk('Linear algebra'); const g = mk('Misc thoughts', { parent: a.id });
  const h = mk('Kubernetes basics'); const i = mk('Postgres indexing');
  const items = [root, a, b, c, d, e, f, g, h, i]; const cl = (x) => K.classify(items, x);
  assert.deepEqual([a, b, c, d, e, f, h, i].map((x) => cl(x).sub), ['dsa', 'sysdesign', 'llm', 'agents', 'dl', 'math', 'containers', 'sd-data']);
  assert.deepEqual([a, b, c, h].map((x) => cl(x).catName), ['DSA', 'System design', 'AI', 'Cloud & DevOps']);
  assert.equal(cl(g).sub, 'dsa', 'no words of its own → inherits from its parent');
  assert.equal(cl(mk('Zebra')).sub, 'other');
  const forced = { ...c, meta: { ...c.meta, domain: 'career' } }; assert.equal(K.classify([root, forced], forced).sub, 'career');
  const catOnly = { ...c, meta: { ...c.meta, domain: 'c-sd' } }; const co = K.classify([catOnly], catOnly); assert.equal(co.cat, 'c-sd'); assert.equal(co.sub, null); assert.equal(co.color, co.catColor);
  assert.equal(K.normalize({ ...c, meta: { ...c.meta, domain: 'Bad Id!' } }, c.id).meta.domain, '', 'malformed ids are dropped');
  // colour families: every sub is a shade of its category (close hue), and categories differ from each other
  const hue = (hex) => { const n = parseInt(hex.slice(1), 16), r = (n >> 16) / 255, g2 = ((n >> 8) & 255) / 255, b2 = (n & 255) / 255, mx = Math.max(r, g2, b2), mn = Math.min(r, g2, b2), dd = mx - mn; if (!dd) return 0; let H = mx === r ? (g2 - b2) / dd : mx === g2 ? (b2 - r) / dd + 2 : (r - g2) / dd + 4; return ((H * 60) + 360) % 360; };
  const T = K.taxonomy(); for (const n of T.node.values()) if (!n.general && n.cat !== 'c-other') { const dh = Math.abs(hue(n.color) - hue(n.catColor)); assert.ok(Math.min(dh, 360 - dh) < 30, n.id + ' is a shade of ' + n.catName); }
  assert.equal(new Set(T.cats.map((x) => x.color)).size, T.cats.length);
  assert.equal(K.colorFor(b, 'category', items), T.node.get('c-sd').color); assert.equal(K.colorFor(b, 'subcategory', items), T.node.get('sysdesign').color);
  assert.notEqual(K.colorFor(c, 'subcategory', items), K.colorFor(d, 'subcategory', items), 'subcategories of one category are distinguishable');
});

test('your own taxonomy: new categories/subcategories, keywords and colours; invalid parts dropped; "other" always exists', () => {
  const raw = { cats: [{ id: 'c-ai', name: 'AI', color: '#6c8cff', subs: [{ id: 'llm', name: 'LLMs' }, { id: 'robotics', name: 'Robotics', keywords: ['ROS', 'manipulator'] }] },
    { id: 'c-fin', name: 'Finance', color: '#00cc88', keywords: ['stocks'], subs: [{ id: 'crypto', name: 'Crypto', color: '#123456', keywords: ['bitcoin'] }] }, { id: 'BAD ID', name: 'x', subs: [] }, { id: 'c-ai', name: 'dup' }] };
  const T = K.taxonomy(raw); assert.deepEqual(T.cats.map((c) => c.id), ['c-ai', 'c-fin', 'c-other']); assert.ok(T.node.has('other'));
  const x = mk('Intro to ROS'), y = mk('Bitcoin halving'), z = mk('Index stocks'), w = mk('Transformers'); const all = [x, y, z, w];
  assert.equal(K.classify(all, x, raw).sub, 'robotics'); assert.equal(K.classify(all, y, raw).color, '#123456'); assert.equal(K.classify(all, z, raw).cat, 'c-fin'); assert.equal(K.classify(all, z, raw).sub, null);
  assert.equal(K.classify(all, w, raw).sub, 'llm', 'built-in rules still apply to subcategories that exist');
  assert.equal(K.classify([mk('Kubernetes')], mk('Kubernetes'), raw).sub, 'other', 'rules for removed subcategories are ignored');
  assert.equal(K.cleanTaxonomy(null).cats.length, K.DEFAULT_TAXONOMY.cats.length);
});

test('full-screen layout: deterministic, finite, every card placed, and linked cards end up nearer than strangers', () => {
  const a = mk('A', { type: 'area' }); const b = mk('B', { parent: a.id }); const c = mk('C', { parent: a.id }); const d = mk('D', { parent: b.id }); const z = mk('Z');
  const items = [a, b, c, d, z]; const L1 = K.layoutCards(items), L2 = K.layoutCards(items);
  assert.deepEqual(L1, L2); assert.equal(Object.keys(L1).length, 5); assert.ok(Object.values(L1).every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
  const dist = (p, q) => Math.hypot(L1[p.id].x - L1[q.id].x, L1[p.id].y - L1[q.id].y);
  assert.ok(dist(a, b) < dist(a, z) + 200 && dist(b, d) < 400, 'parent-child cards sit close');
  const noOverlap = (L) => { const ids = Object.keys(L); for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) assert.ok(Math.abs(L[ids[i]].x - L[ids[j]].x) >= 168 || Math.abs(L[ids[i]].y - L[ids[j]].y) >= 64, 'cards ' + ids[i] + ' and ' + ids[j] + ' overlap'); };
  noOverlap(L1);
  const web = Array.from({ length: 40 }, (_, i) => mk('card ' + i, { parent: i > 3 ? undefined : null })); web.forEach((x, i) => { if (i > 3) x.parent = web[i % 4].id; if (i > 10) x.rels = [{ to: web[i - 7].id, label: 'x' }]; }); noOverlap(K.layoutCards(web));
  const many = Array.from({ length: 300 }, (_, i) => mk('n' + i, { parent: i ? undefined : null })); const t0 = Date.now(); K.layoutCards(many); assert.ok(Date.now() - t0 < 3000, 'a 300-card layout is fast enough');
  assert.deepEqual(K.layoutCards([]), {});
});

test('group-by-category layout: every card inside its own region, regions never overlap; spacing option spreads cards out', () => {
  const its = []; ['AI', 'SD', 'DSA'].forEach((g, gi) => { for (let i = 0; i < 6 + gi * 3; i++) its.push(mk(g + ' item ' + i, { meta: { tags: [g] } })); });
  const { pos, regions } = K.layoutGroups(its, (x) => x.meta.tags[0], { order: ['SD'] });
  assert.equal(regions[0].key, 'SD', 'preferred order respected'); assert.equal(Object.keys(pos).length, its.length);
  for (const it of its) { const r = regions.find((g) => g.key === it.meta.tags[0]); const p = pos[it.id]; assert.ok(p.x - 84 >= r.x && p.x + 84 <= r.x + r.w && p.y - 32 >= r.y && p.y + 32 <= r.y + r.h, it.title + ' sits inside ' + r.key); }
  for (let i = 0; i < regions.length; i++) for (let j = i + 1; j < regions.length; j++) { const a = regions[i], b = regions[j]; assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, 'regions overlap'); }
  assert.deepEqual(K.layoutGroups(its, (x) => x.meta.tags[0]), K.layoutGroups(its, (x) => x.meta.tags[0]), 'deterministic');
  const area = (L) => { const P = Object.values(L); return (Math.max(...P.map((p) => p.x)) - Math.min(...P.map((p) => p.x))) * (Math.max(...P.map((p) => p.y)) - Math.min(...P.map((p) => p.y))); };
  const web = Array.from({ length: 24 }, (_, i) => mk('n' + i)); web.forEach((x, i) => { if (i) x.parent = web[Math.floor((i - 1) / 3)].id; });
  assert.ok(area(K.layoutCards(web, { spread: 1.8 })) > area(K.layoutCards(web, { spread: 1 })) * 1.3, 'airy spacing uses more room');
});
