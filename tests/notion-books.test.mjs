// Notion "Books" layer: Galaxy hub > Books > chapters, Index, Export guide. One-way, idempotent, nothing deleted, Book untouched.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createNotion, mirror, SECTION_TITLE, DB_TITLE, LEGACY_SECTION_TITLE, LEGACY_DB_TITLE } from '../scripts/lib/notion-mirror.mjs';
import { model, stripCount, REV_RE, BOOKS_TITLE, INDEX_TITLE, GUIDE_TITLE } from '../scripts/lib/notion-books.mjs';
import { fakeNotion } from './_helpers/fake-notion.mjs';

const core = createRequire(import.meta.url)('../app/lg-knowledge-core.js');
let seq = 0; const rnd = () => ((++seq * 0.0731) % 1);
const mk = (title, extra = {}) => core.makeItem({ title, ...extra }, { rnd, now: 1000 });
function atlas() {
  const area = mk('AI Curriculum', { type: 'area' });
  const tr = mk('Transformers', { parent: area.id, notes: '# Attention\nKV cache.', meta: { status: 'active', progress: 40 } });
  const sa = mk('Self-attention', { parent: tr.id, type: 'concept', meta: { status: 'done', progress: 100 } });
  const k8 = mk('Kubernetes basics', { parent: area.id, notes: 'Pods and services.' });
  const odd = mk('Zebra stripes', { notes: 'Totally unrelated.' });
  return { area, tr, sa, k8, odd, items: [area, tr, sa, k8, odd] };
}
const client = (fx) => createNotion('secret_test_token_1234567890abcdefghij', fx.fetchImpl, { gapMs: 0, sleep: async () => {} });
const go = async (items, fx, extra = {}) => { let out; let n = 0; do { out = await mirror({ items, notion: client(fx), mode: 'sync', maxOps: 200, ...extra }); } while (out.remaining > 0 && ++n < 20); return out; };
const kids = (fx, id) => fx.blocks.get(id) || [];
const pagesOf = (fx, id) => kids(fx, id).filter((b) => b.type === 'child_page');
const titlesOf = (fx, id) => pagesOf(fx, id).map((b) => b.child_page.title);
const byTitle = (fx, id, key) => pagesOf(fx, id).find((b) => stripCount(b.child_page.title) === key);
const hub = (fx) => [...fx.pages.values()].find((p) => p.parent && p.parent.page_id === fx.BOOK && p.properties.title.title[0].text.content === SECTION_TITLE);
const text = (blocks) => blocks.map((b) => ((b[b.type] || {}).rich_text || []).map((r) => (r.text ? r.text.content : r.mention ? '@' + r.mention.page.id : '')).join('')).join('\n');
const structureWrites = (fx, from) => fx.log.slice(from).filter((l) => ['PATCH', 'DELETE'].includes(l.method) || (l.method === 'POST' && (l.path === '/pages' || l.path === '/databases')));

test('model: one book per used category, one chapter per used subcategory, every item in exactly one chapter', () => {
  const a = atlas(); const m = model(a.items);
  assert.ok(m.books.length >= 2 && m.books.some((b) => b.name === 'AI') && m.books.some((b) => b.name === 'Other'));
  const seen = m.books.flatMap((b) => b.chapters.flatMap((c) => c.items.map((i) => i.id)));
  assert.equal(seen.length, a.items.length); assert.equal(new Set(seen).size, a.items.length);
  for (const b of m.books) assert.equal(b.chapters.reduce((n, c) => n + c.items.length, 0), b.items.length);
});

test('the Galaxy hub gets Books > chapters, an A–Z Index, an Export guide and a Start-here intro; chapters link to the item pages', async () => {
  const fx = fakeNotion(); const a = atlas(); await go(a.items, fx);
  const h = hub(fx); assert.ok(h, 'hub exists');
  assert.deepEqual(titlesOf(fx, h.id).map(stripCount).sort(), [BOOKS_TITLE, GUIDE_TITLE, INDEX_TITLE].sort());
  const m = model(a.items); const booksId = byTitle(fx, h.id, BOOKS_TITLE).id;
  assert.deepEqual(titlesOf(fx, booksId).sort(), m.books.map((b) => `${b.name} (${b.items.length})`).sort());
  const rowPage = (it) => fx.rows().find((r) => fx.text(r, 'Galaxy ID') === it.id).id;
  const ai = m.books.find((b) => b.name === 'AI'); const aiPage = byTitle(fx, booksId, 'AI');
  assert.deepEqual(titlesOf(fx, aiPage.id).sort(), ai.chapters.map((c) => `${c.name} (${c.items.length})`).sort());
  const llm = ai.chapters.find((c) => c.items.some((i) => i.id === a.tr.id)); const body = text(kids(fx, byTitle(fx, aiPage.id, llm.key).id));
  assert.ok(body.includes('@' + rowPage(a.tr)), 'the chapter links to the item\'s database page'); assert.ok(body.includes('40%'));
  assert.ok(body.includes('Attention') && !body.includes('# Attention'), 'a one-line summary, markdown marks stripped');
  const idx = text(kids(fx, byTitle(fx, h.id, INDEX_TITLE).id)); for (const it of a.items) assert.ok(idx.includes('@' + rowPage(it)), 'index lists ' + it.title);
  assert.ok(idx.indexOf('\nA\n') < idx.indexOf('\nZ\n'), 'sorted A–Z');
  // hub: original callout first, Start-here group right after it, database after that, generated pages last
  const hb = kids(fx, h.id); assert.equal(hb[0].type, 'callout'); assert.equal(hb[1].type, 'heading_2'); assert.ok(hb.findIndex((b) => b.type === 'child_database') > 2);
  assert.match(text(hb.slice(0, 4)), /5 items/);
  for (const id of [booksId, byTitle(fx, h.id, INDEX_TITLE).id, aiPage.id]) assert.match(text(kids(fx, id).slice(0, 1)), /rev [0-9a-f]{12}/);
  assert.ok(fx.bookUntouched());
  assert.equal(fx.rows().length, 5, 'the database still has one row per item');
  assert.ok(![...fx.blocks.values()].flat().some((b) => b.type === 'child_database' && b.child_database.title !== DB_TITLE));
});

test('re-running changes nothing: no writes at all when Galaxy did not change', async () => {
  const fx = fakeNotion(); const a = atlas(); await go(a.items, fx);
  const before = fx.log.length; const out = await go(a.items, fx);
  assert.equal(out.pages, 0); assert.equal(structureWrites(fx, before).length, 0);
});

test('a Galaxy edit rewrites only the pages it touches; counts in titles follow; no duplicate pages; a new category adds a new book', async () => {
  const fx = fakeNotion(); const a = atlas(); await go(a.items, fx);
  const h = hub(fx); const booksId = byTitle(fx, h.id, BOOKS_TITLE).id; const pagesBefore = fx.pages.size;
  const before = fx.log.length;
  const edited = a.items.map((i) => (i.id === a.odd.id ? { ...i, notes: 'Changed note.' } : i));
  await go(edited, fx);
  const touched = new Set(structureWrites(fx, before).map((l) => l.path)); assert.ok(touched.size <= 12, 'a one-note edit touches a handful of pages, not the whole library');
  assert.equal(fx.pages.size, pagesBefore, 'no duplicate pages');
  // add an item: counts change in titles, still one page per key
  const extra = mk('Tokenization of text', { parent: a.area.id }); const grown = [...edited, extra];
  await go(grown, fx); const m = model(grown);
  assert.deepEqual(titlesOf(fx, booksId).sort(), m.books.map((b) => `${b.name} (${b.items.length})`).sort());
  assert.equal(new Set(titlesOf(fx, booksId).map(stripCount)).size, titlesOf(fx, booksId).length);
  // a brand-new category appears as its own book
  const cloud = mk('Terraform modules', { parent: null }); const more = [...grown, cloud]; await go(more, fx);
  assert.deepEqual(titlesOf(fx, booksId).sort(), model(more).books.map((b) => `${b.name} (${b.items.length})`).sort());
  assert.ok(fx.bookUntouched());
});

test('nothing is ever deleted: a category emptied in Galaxy keeps its page, marked empty', async () => {
  const fx = fakeNotion(); const a = atlas(); await go(a.items, fx);
  const h = hub(fx); const booksId = byTitle(fx, h.id, BOOKS_TITLE).id; const other = byTitle(fx, booksId, 'Other'); assert.ok(other);
  await go(a.items.filter((i) => i.id !== a.odd.id), fx);
  const still = byTitle(fx, booksId, 'Other'); assert.ok(still, 'page kept'); assert.equal(still.id, other.id); assert.equal(still.child_page.title, 'Other (0)');
  assert.match(text(kids(fx, still.id)), /empty/);
  assert.ok(!fx.log.some((l) => l.method === 'DELETE' && pagesOf(fx, h.id).some((p) => l.path.endsWith(p.id))), 'no generated page is deleted');
  assert.ok(fx.rows().some((r) => fx.text(r, 'Galaxy ID') === a.odd.id), 'its database row is still there, flagged archived');
});

test('a section made by an earlier version is renamed in place: same page, same database, no second copy', async () => {
  const fx = fakeNotion(); const c = client(fx);
  const sec = await c.request('POST', '/pages', { parent: { page_id: fx.BOOK }, properties: { title: { title: [{ type: 'text', text: { content: LEGACY_SECTION_TITLE } }] } }, children: [{ object: 'block', type: 'callout', callout: { rich_text: [{ type: 'text', text: { content: 'old note' } }] } }] });
  const db = await c.request('POST', '/databases', { parent: { type: 'page_id', page_id: sec.id }, title: [{ type: 'text', text: { content: LEGACY_DB_TITLE } }], properties: { Name: { title: {} }, 'Galaxy ID': { rich_text: {} } } });
  const a = atlas(); await go(a.items, fx);
  const sections = [...fx.pages.values()].filter((p) => p.parent && p.parent.page_id === fx.BOOK);
  assert.equal(sections.length, 1, 'no duplicate section'); assert.equal(sections[0].id, sec.id);
  assert.equal(sections[0].properties.title.title[0].text.content, SECTION_TITLE);
  assert.equal(fx.dbs.size, 1); assert.equal(fx.dbs.get(db.id).title[0].text.content, DB_TITLE);
  assert.equal(fx.rows().length, 5);
  assert.equal(kids(fx, sec.id)[0].type, 'callout', 'the original callout stays first');
  assert.ok(byTitle(fx, sec.id, BOOKS_TITLE));
});

test('big chapters respect Notion limits: <=100 blocks per request, nothing lost', async () => {
  const fx = fakeNotion(); const area = mk('AI Curriculum', { type: 'area' });
  const many = Array.from({ length: 230 }, (_, i) => mk('Transformer variant ' + (i + 1), { parent: area.id, notes: 'Note ' + i }));
  const items = [area, ...many]; await go(items, fx);
  for (const l of fx.log) { const n = l.body && (l.body.children ? l.body.children.length : 0); assert.ok(!n || n <= 100, 'request with ' + n + ' children'); }
  const h = hub(fx); const ai = byTitle(fx, byTitle(fx, h.id, BOOKS_TITLE).id, 'AI'); const ch = pagesOf(fx, ai.id).find((c) => /\((2[23]\d)\)$/.test(c.child_page.title)); assert.ok(ch, 'the big chapter exists: ' + titlesOf(fx, ai.id).join(' | '));
  const body = text(kids(fx, ch.id)); const rowIds = new Set(fx.rows().map((r) => r.id));
  assert.ok((body.match(/@[0-9a-f]{32}/g) || []).filter((x) => rowIds.has(x.slice(1))).length >= 230, 'every item is linked');
  const idx = text(kids(fx, byTitle(fx, h.id, INDEX_TITLE).id)); assert.equal((idx.match(/@[0-9a-f]{32}/g) || []).length, 231);
});

test('bounded batches still converge with the books layer, and the rev marker is stable across runs', async () => {
  const fx = fakeNotion(); const a = atlas(); let out, n = 0;
  do { out = await mirror({ items: a.items, notion: client(fx), mode: 'sync', maxOps: 3 }); n++; } while (out.remaining > 0 && n < 80);
  assert.equal(out.remaining, 0); assert.ok(n > 2, 'several small batches were needed');
  const h = hub(fx); const first = (id) => REV_RE.exec(text(kids(fx, id).slice(0, 1)))[1];
  const idx = byTitle(fx, h.id, INDEX_TITLE).id; const r1 = first(idx);
  const before = fx.log.length; await go(a.items, fx); assert.equal(first(idx), r1); assert.equal(structureWrites(fx, before).length, 0);
});

test('no secrets in generated pages', async () => {
  const fx = fakeNotion(); await go(atlas().items, fx);
  const blob = JSON.stringify([...fx.blocks.values()]); assert.ok(!/secret_[A-Za-z0-9]{10,}|ntn_[A-Za-z0-9]{10,}|eyJ[A-Za-z0-9._-]{20,}/.test(blob));
});
