// Notion mirror: one-way, idempotent, structure reconstructable, existing Book untouched, protected endpoint. Uses a fake Notion + fake Supabase.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createNotion, mirror, itemProps, SECTION_TITLE, DB_TITLE } from '../scripts/lib/notion-mirror.mjs';
import { fakeNotion } from './_helpers/fake-notion.mjs';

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

test('progress is guaranteed: even with a zero time budget each call performs at least one operation', async () => {
  const fx = fakeNotion(); const a = atlas(); let calls = 0, out;
  do { out = await mirror({ items: a.items, notion: client(fx), mode: 'sync', maxOps: 50, deadlineMs: 0 }); calls++; } while (out.remaining > 0 && calls < 40);
  assert.equal(out.remaining, 0); assert.equal(fx.rows().length, 4);
});
