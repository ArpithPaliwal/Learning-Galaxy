// Galaxy → Notion "Books" layer (ONE-WAY, derived). Turns the flat Atlas into a readable, structured library inside the Galaxy hub page:
//
//   Galaxy (hub)                    Start here · stats · how to read it            (managed block group, between the first callout and the database)
//   ├─ All items                    the full database (one row per item; exportable, carries every ID)       ← written by notion-mirror.mjs
//   ├─ Books                        one book per category (AI, System design, …)
//   │    └─ <Book> (n)              one chapter per subcategory (LLMs & transformers, …)
//   │         └─ <Chapter> (n)      items grouped by their top-level area; each line links to the item's database page
//   ├─ Index                        every item A–Z with its book › chapter
//   └─ Export guide                 how to download everything from Notion and how to rebuild the tree from it
//
// Contract (same as the database mirror): Galaxy is the source of truth, nothing is read back, nothing is ever deleted.
//  - Pages are found by a stable key (their title without the trailing "(n)" count), so renames/counts never create duplicates.
//  - Every generated page starts with a callout that ends in a grey "rev <hash>" marker. A page is rewritten only when its hash
//    changes, so a quiet run costs a few reads and zero writes.
//  - Categories that become empty are kept: their page is rewritten as "empty", never removed.
import { createHash } from 'node:crypto';
import core from '../../app/lg-knowledge-core.js';

export const BOOKS_TITLE = 'Books';
export const INDEX_TITLE = 'Index';
export const GUIDE_TITLE = 'Export guide';
export const REV_RE = /rev ([0-9a-f]{12})/;
const STATUS_ICON = { idea: '💡', active: '🟢', paused: '⚪', done: '✅' };
const MAX_TOP = 90; // blocks per request (Notion allows 100)
const GREY = { color: 'gray' };

/* ---------- tiny block helpers ---------- */
const cut = (s, n) => { const t = String(s || ''); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; };
const run = (content, annotations) => ({ type: 'text', text: { content: String(content).slice(0, 1900) }, ...(annotations ? { annotations } : {}) });
const bold = (c) => run(c, { bold: true });
const grey = (c) => run(c, GREY);
const mention = (id, fallback) => (id ? { type: 'mention', mention: { type: 'page', page: { id } } } : run(fallback));
const para = (...rt) => ({ object: 'block', type: 'paragraph', paragraph: { rich_text: rt.flat() } });
const h2 = (t) => ({ object: 'block', type: 'heading_2', heading_2: { rich_text: [run(t)] } });
const h3 = (...rt) => ({ object: 'block', type: 'heading_3', heading_3: { rich_text: rt.flat() } });
const bullet = (rt, children) => ({ object: 'block', type: 'bulleted_list_item', bulleted_list_item: { rich_text: rt, ...(children && children.length ? { children } : {}) } });
const callout = (emoji, rt) => ({ object: 'block', type: 'callout', callout: { icon: { type: 'emoji', emoji }, rich_text: rt } });
const divider = () => ({ object: 'block', type: 'divider', divider: {} });
const toggle = (title, children) => ({ object: 'block', type: 'toggle', toggle: { rich_text: [bold(title)], children } });
const hashOf = (x) => createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 12);
/** Append the grey "rev" marker to the text of block `at` (a callout/paragraph); the hash covers everything else. */
export function withRev(blocks, at = 0) {
  const rev = hashOf(blocks); const out = JSON.parse(JSON.stringify(blocks)); const blk = out[at];
  blk[blk.type].rich_text.push(grey(' · rev ' + rev)); return { blocks: out, rev };
}
export const stripCount = (title) => String(title || '').replace(/\s*\(\d+\)\s*$/, '').trim();
const plain = (arr) => (arr || []).map((x) => x.plain_text || (x.text && x.text.content) || '').join('');

/* ---------- model: books → chapters → items ---------- */
const hue = (hex) => { const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return 210; const n = parseInt(m[1], 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255, mx = Math.max(r, g, b), d = mx - Math.min(r, g, b); if (!d) return 210; const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return (h * 60 + 360) % 360; };
const bookIcon = (hex) => { const h = hue(hex); return h < 20 || h >= 330 ? '📕' : h < 50 ? '📙' : h < 70 ? '📒' : h < 170 ? '📗' : h < 260 ? '📘' : '📔'; };
const summary = (it) => cut(String(it.notes || '').split('\n').map((l) => l.replace(/^[#>*\-\s]+/, '').trim()).find(Boolean) || '', 110);
export function model(items) {
  const tax = core.taxonomy(items.taxonomy); const cls = new Map(items.map((i) => [i.id, core.classify(items, i, tax)]));
  const books = [];
  for (const c of tax.cats) {
    const mine = items.filter((i) => cls.get(i.id).cat === c.id); if (!mine.length) continue;
    const chapters = [];
    for (const s of c.subs) { const x = mine.filter((i) => cls.get(i.id).sub === s.id); if (x.length) chapters.push({ key: s.name, name: s.name, items: x }); }
    const general = mine.filter((i) => !cls.get(i.id).sub); if (general.length) chapters.push({ key: 'General', name: 'General', items: general });
    books.push({ key: c.name, name: c.name, color: c.color, items: mine, chapters });
  }
  return { books, cls, tax };
}
const doneCount = (xs) => xs.filter((i) => i.meta.status === 'done').length;
const avg = (xs) => (xs.length ? Math.round(xs.reduce((a, i) => a + (i.meta.progress || 0), 0) / xs.length) : 0);
const stats = (xs) => `${xs.length} item${xs.length === 1 ? '' : 's'} · ${doneCount(xs)} done · ${avg(xs)}% average progress`;

/* ---------- page bodies (pure) ---------- */
function line(it, pageOf) {
  const p = it.meta.progress ? ` · ${it.meta.progress}%` : ''; const s = summary(it);
  return [run((STATUS_ICON[it.meta.status] || '•') + ' '), mention(pageOf.get(it.id), it.title), grey(p + (s ? ' — ' + s : ''))];
}
function chapterBlocks(book, ch, items, pageOf) {
  const byTitle = (x, y) => x.title.localeCompare(y.title, 'en', { sensitivity: 'base' }); const topOf = (i) => core.pathOf(items, i.id)[0] || i;
  const groups = new Map(); for (const it of ch.items) { const t = topOf(it); if (!groups.has(t.id)) groups.set(t.id, { top: t, members: [] }); groups.get(t.id).members.push(it); }
  const B = [callout('🔖', [bold(`${book.name} › ${ch.name}`), run('  ' + stats(ch.items))])];
  for (const g of [...groups.values()].sort((x, y) => byTitle(x.top, y.top))) {
    B.push(h3(mention(pageOf.get(g.top.id), g.top.title)));
    const ids = new Set(g.members.map((m) => m.id)); const kids = (id) => g.members.filter((m) => m.parent === id).sort(byTitle);
    const flat = []; const seen = new Set(); // Notion nests two levels per request: anything deeper is listed after its ancestor instead of being lost
    const collect = (k) => { if (seen.has(k.id)) return; seen.add(k.id); flat.push(k); kids(k.id).forEach(collect); };
    const node = (it, d) => { const ks = kids(it.id); if (d >= 2) { ks.forEach(collect); return bullet(line(it, pageOf)); } return bullet(line(it, pageOf), ks.map((k) => node(k, d + 1))); };
    const roots = g.members.filter((m) => m.id !== g.top.id && (!m.parent || m.parent === g.top.id || !ids.has(m.parent))).sort(byTitle);
    for (const r of roots) B.push(node(r, 0));
    for (const f of flat) B.push(bullet(line(f, pageOf)));
    if (!roots.length) for (const m of g.members.filter((x) => x.id === g.top.id)) B.push(bullet(line(m, pageOf)));
  }
  return B;
}
function bookBlocks(book) {
  return [callout(bookIcon(book.color), [bold(book.name), run('  ' + stats(book.items) + ` · ${book.chapters.length} chapter${book.chapters.length === 1 ? '' : 's'}`)]),
    para(grey('Chapters are the pages below, one per subcategory. Each chapter lists its items grouped by area, with status, progress and a one-line summary; click a name to open the full note.'))];
}
function booksBlocks(m) {
  return [callout('📚', [bold('Books'), run(`  ${m.books.length} categor${m.books.length === 1 ? 'y' : 'ies'} · ${m.books.reduce((a, b) => a + b.chapters.length, 0)} chapters`)]),
    para(grey('One book per category, one chapter per subcategory. Categories and subcategories are the ones you manage in Galaxy → Atlas → ⚙ Categories.'))];
}
function indexBlocks(m, items, pageOf) {
  const where = new Map(); for (const b of m.books) for (const ch of b.chapters) for (const i of ch.items) where.set(i.id, `${b.name} › ${ch.name}`);
  const B = [callout('📑', [bold('Index'), run(`  every item A–Z · ${items.length} total`)])];
  const letter = (t) => { const c = String(t || '#').trim().charAt(0).toUpperCase(); return /[A-Z]/.test(c) ? c : /[0-9]/.test(c) ? '0–9' : '#'; };
  let cur = ''; for (const it of [...items].sort((a, b) => a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }))) {
    const L = letter(it.title); if (L !== cur) { cur = L; B.push(h3(run(L))); }
    B.push(bullet([mention(pageOf.get(it.id), it.title), grey(' — ' + (where.get(it.id) || ''))]));
  }
  return B;
}
function guideBlocks() {
  const li = (t) => bullet([run(t)]);
  return [callout('📤', [bold('Export & rebuild guide'), run('  your data is yours; this is how to take it out')]),
    h2('Download everything from Notion'),
    li('Open this “Galaxy” page → ••• (top right) → Export → choose Markdown & CSV, tick “Include subpages”, then Export.'),
    li('For just the table: open “All items” → ••• → Export → CSV. Every row carries Galaxy ID, Parent ID, Path, Relations (label>ID), Notes, Links, Status, Progress, Tags and Updated.'),
    h2('Rebuild the structure from an export'),
    li('Galaxy ID is the permanent identity of an item. It never changes when you rename or move an item.'),
    li('Parent ID points at the parent’s Galaxy ID (empty = top level). Path shows the same hierarchy as readable text.'),
    li('“Relations (label>ID)” lists cross-links as label>Galaxy ID, separated by “; ”. Category and Domain give the book and chapter.'),
    h2('Where the real data lives'),
    li('Learning Galaxy is the source of truth. This Notion section is a one-way mirror: edits made here are overwritten by the next sync and are never read back.'),
    li('Galaxy itself exports everything too: Atlas → ⋯ → Export (JSON, CSV or Markdown). Keep a JSON copy as your full backup.'),
    toggle('How the books are made', [para(run('Books are categories, chapters are subcategories, and each item sits in exactly one chapter. Items keep their own tree (area → topic) in the database and in the chapter lists; cross-links live in the database’s “Related” column.'))])];
}
function hubBlocks(m, items) {
  const chapters = m.books.reduce((a, b) => a + b.chapters.length, 0); const last = items.reduce((a, i) => Math.max(a, Date.parse(i.updated) || (typeof i.updated === 'number' ? i.updated : 0)), 0);
  const li = (lead, rest) => bullet([bold(lead), run(' — ' + rest)]);
  return [h2('Start here'),
    para(run(`${items.length} items · ${m.books.length} book${m.books.length === 1 ? '' : 's'} · ${chapters} chapters` + (last ? ` · last Galaxy change ${new Date(last).toISOString().slice(0, 10)}` : ''))),
    li('Books', 'browse by category → chapter → item.'), li('Index', 'every item A–Z, with where it lives.'),
    li('All items', 'the full database below: search, filter, sort and export. Each row is one item with its full notes.'), li('Export guide', 'how to download everything and rebuild the tree.')];
}

/* ---------- writing ---------- */
async function kidsOf(notion, id, size = 100) { const out = []; let cursor; do { const r = await notion.request('GET', `/blocks/${id}/children?page_size=${size}${cursor ? '&start_cursor=' + cursor : ''}`); out.push(...(r.results || [])); cursor = r.has_more ? r.next_cursor : null; } while (cursor); return out; }
async function appendChunks(notion, id, blocks, after) {
  for (let i = 0; i < blocks.length; i += MAX_TOP) await notion.request('PATCH', `/blocks/${id}/children`, { children: blocks.slice(i, i + MAX_TOP), ...(i === 0 && after ? { after } : {}) });
}
/** Create or refresh one generated page under `parentId`. `existing` = the child_page block (or undefined). Returns {id, wrote}. */
async function upsertPage(notion, parentId, existing, { title, icon, blocks }) {
  const { blocks: out, rev } = withRev(blocks);
  if (!existing) {
    const p = await notion.request('POST', '/pages', { parent: { page_id: parentId }, icon: { type: 'emoji', emoji: icon }, properties: { title: { title: [{ type: 'text', text: { content: title } }] } }, children: out.slice(0, MAX_TOP) });
    await appendChunks(notion, p.id, out.slice(MAX_TOP)); return { id: p.id, wrote: true };
  }
  let wrote = false;
  const first = await notion.request('GET', `/blocks/${existing.id}/children?page_size=1`); const m = REV_RE.exec(plain(first.results && first.results[0] && (first.results[0][first.results[0].type] || {}).rich_text));
  if (!m || m[1] !== rev) { for (const b of await kidsOf(notion, existing.id)) if (b.type !== 'child_page' && b.type !== 'child_database') await notion.request('DELETE', `/blocks/${b.id}`); await appendChunks(notion, existing.id, out); wrote = true; }
  if (existing.child_page && existing.child_page.title !== title) { await notion.request('PATCH', `/pages/${existing.id}`, { properties: { title: { title: [{ type: 'text', text: { content: title } }] } } }); wrote = true; }
  return { id: existing.id, wrote };
}
const childPages = (blocks) => new Map(blocks.filter((b) => b.type === 'child_page').map((b) => [stripCount(b.child_page.title), b]));

/** Builds/refreshes the hub intro, Books, Index and Export guide. `canWrite()` is checked before every page (return false when the batch budget
 *  is spent); `wrote()` is called after every page that actually changed. Returns {pages, remaining}; call again while remaining > 0. */
export async function syncBooks({ notion, items, pageOf, hubId, canWrite = () => true, wrote = () => {} }) {
  const m = model(items); const res = { pages: 0, remaining: 0 };
  const go = async (fn) => { if (!canWrite()) { res.remaining++; return null; } const r = await fn(); if (r && r.wrote) { res.pages++; wrote(); } return r; };
  const hubPages = childPages(await kidsOf(notion, hubId));
  const page = (parentId, pages, key, spec) => go(() => upsertPage(notion, parentId, pages.get(key), spec));
  const emptyNote = (parentId, blk, k, icon, what) => go(() => upsertPage(notion, parentId, blk, { title: `${k} (0)`, icon, blocks: [callout(icon, [bold(k), run(`  empty: no items in this ${what} any more`)])] }));
  const booksPage = await page(hubId, hubPages, BOOKS_TITLE, { title: BOOKS_TITLE, icon: '📚', blocks: booksBlocks(m) });
  if (booksPage) {
    const bookPages = childPages(await kidsOf(notion, booksPage.id)); const want = new Set();
    for (const b of m.books) {
      want.add(b.key); const bp = await page(booksPage.id, bookPages, b.key, { title: `${b.name} (${b.items.length})`, icon: bookIcon(b.color), blocks: bookBlocks(b) });
      if (!bp) { res.remaining += b.chapters.length; continue; }
      const chPages = childPages(await kidsOf(notion, bp.id)); const wantCh = new Set();
      for (const ch of b.chapters) { wantCh.add(ch.key); await page(bp.id, chPages, ch.key, { title: `${ch.name} (${ch.items.length})`, icon: '🔖', blocks: chapterBlocks(b, ch, items, pageOf) }); }
      for (const [k, blk] of chPages) if (!wantCh.has(k)) await emptyNote(bp.id, blk, k, '🔖', 'chapter');
    }
    for (const [k, blk] of bookPages) if (!want.has(k)) await emptyNote(booksPage.id, blk, k, '📕', 'book');
  }
  await page(hubId, hubPages, INDEX_TITLE, { title: INDEX_TITLE, icon: '📑', blocks: indexBlocks(m, items, pageOf) });
  await page(hubId, hubPages, GUIDE_TITLE, { title: GUIDE_TITLE, icon: '📤', blocks: guideBlocks() });
  // the "Start here" group lives on the hub page itself, between its first callout and its first database/page
  await go(async () => {
    const { blocks: out, rev } = withRev(hubBlocks(m, items), 1);
    const fresh = await kidsOf(notion, hubId); const stop = fresh.findIndex((b, i) => i > 0 && (b.type === 'child_database' || b.type === 'child_page'));
    const region = fresh.slice(1, stop < 0 ? fresh.length : stop);
    const have = region.map((b) => REV_RE.exec(plain((b[b.type] || {}).rich_text))).find(Boolean);
    if (have && have[1] === rev) return { wrote: false };
    for (const b of region) await notion.request('DELETE', `/blocks/${b.id}`);
    await appendChunks(notion, hubId, out, fresh[0] && fresh[0].id); return { wrote: true };
  });
  return res;
}
