// Galaxy → Notion mirror (ONE-WAY). Pure orchestration over an injected Notion client, so it is unit-testable with a fake.
// Contract:
//  - Learning Galaxy is the source of truth; nothing is ever read back from Notion into Galaxy.
//  - Everything is written into ONE child page of "Arpith's Learning Galaxy Book": the "Galaxy" hub (earlier name: "Galaxy Atlas (mirror)").
//    The Book's existing blocks/pages are never edited, moved or deleted. Inside the hub: the "All items" database (this file) and the
//    generated Books / Index / Export guide pages (notion-books.mjs).
//  - One Notion database page per Galaxy item, matched by the stable Galaxy ID (idempotent: re-running updates, never duplicates).
//  - Parent/relationship info is stored twice: as Notion relations (nice in Notion) AND as plain text columns
//    (Galaxy ID, Parent ID, Path, "Relations (label>ID)") so the tree can be rebuilt from a CSV/Markdown export alone.
//  - Items deleted in Galaxy are flagged "Archived in Galaxy" in Notion, never deleted.
import { createHash } from 'node:crypto';
import core from '../../app/lg-knowledge-core.js';
import { syncBooks } from './notion-books.mjs';

export const SECTION_TITLE = 'Galaxy';
export const DB_TITLE = 'All items';
// earlier versions used these names; they are still found and renamed in place (no duplicate section, no data moved)
export const LEGACY_SECTION_TITLE = 'Galaxy Atlas (mirror)';
export const LEGACY_DB_TITLE = 'Galaxy Atlas items';
export const NOTION_VERSION = '2022-06-28';
const BOOK_TITLE = "arpith's learning galaxy book";
const norm = (s) => String(s || '').toLowerCase().replace(/[\u2018\u2019\u02bc`]/g, "'").replace(/\s+/g, ' ').trim();

/* ---------- Notion client (token never leaves this closure; never logged) ---------- */
export function createNotion(token, fetchImpl = fetch, opts = {}) {
  const gap = opts.gapMs ?? 340; let last = 0; const sleep = opts.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  async function request(method, path, body) {
    for (let attempt = 0; ; attempt++) {
      const wait = last + gap - Date.now(); if (wait > 0) await sleep(wait); last = Date.now();
      const res = await fetchImpl('https://api.notion.com/v1' + path, { method, headers: { authorization: 'Bearer ' + token, 'notion-version': NOTION_VERSION, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      if ((res.status === 429 || res.status >= 500) && attempt < 3) { await sleep(Math.min(4000, Number(res.headers && res.headers.get && res.headers.get('retry-after') || 1) * 1000)); continue; }
      const text = await res.text(); let json; try { json = text ? JSON.parse(text) : {}; } catch { json = {}; }
      if (!res.ok) { const e = new Error(`Notion ${method} ${path.split('?')[0].replace(/[0-9a-f-]{32,36}/g, ':id')} → ${res.status} ${json.code || ''}`.trim()); e.status = res.status; e.code = json.code; throw e; }
      return json;
    }
  }
  return { request, calls: () => 0 };
}

/* ---------- property / block builders ---------- */
const chunk = (text, n = 1900) => { const out = []; const s = String(text || ''); for (let i = 0; i < s.length && out.length < 100; i += n) out.push({ type: 'text', text: { content: s.slice(i, i + n) } }); return out; };
const rt = (text) => ({ rich_text: chunk(text) });
const sel = (name) => (name ? { select: { name: String(name).replace(/,/g, ' ').slice(0, 100) } } : { select: null });

export function contentHash(item, items) {
  const path = core.pathOf(items, item.id).map((a) => a.title).join(' / ');
  return createHash('sha256').update(JSON.stringify([item.title, item.type, item.parent || '', path, item.meta.status, item.meta.progress, item.meta.tags, !!item.meta.pinned, item.meta.color || '', (() => { const c = core.classify(items, item, items.taxonomy); return c.catName + '/' + c.subName; })(), item.notes, item.links.map(({ desc, text, tk, tt, ...rest }) => rest), item.rels, item.topicRef || ''])).digest('hex').slice(0, 32);
}
/** items.taxonomy (optional) = the user's category tree from meta/atlasTaxonomy; Domain holds the subcategory name. */
export function itemProps(item, items, archived = false) {
  const path = core.pathOf(items, item.id).map((a) => a.title).join(' / ');
  const u = Date.parse(item.updated) || (typeof item.updated === 'number' ? item.updated : 0);
  const p = {
    Name: { title: chunk(item.title || 'Untitled', 1900).slice(0, 1) },
    'Galaxy ID': rt(item.id), Type: sel(item.type), 'Parent ID': rt(item.parent || ''), Path: rt(path),
    Status: sel(item.meta.status), Progress: { number: Math.max(0, Math.min(1, (item.meta.progress || 0) / 100)) },
    Tags: { multi_select: item.meta.tags.slice(0, 50).map((t) => ({ name: t.replace(/,/g, ' ').slice(0, 100) })) },
    Pinned: { checkbox: !!item.meta.pinned },
    Color: sel(item.meta.color ? core.colorName(item.meta.color) : ''),
    ...(() => { const c = core.classify(items, item, items.taxonomy); return { Category: sel(c.catName), Domain: sel(c.subName) }; })(),
    Notes: rt(item.notes),
    Links: rt(item.links.map((l) => (l.label ? l.label + ' | ' : '') + l.url).join('\n')),
    'Relations (label>ID)': rt(item.rels.map((r) => r.label + '>' + r.to).join('; ')),
    'Topic ref': rt(item.topicRef || ''),
    'Archived in Galaxy': { checkbox: !!archived },
    'Content hash': rt(contentHash(item, items)),
  };
  if (u) p.Updated = { date: { start: new Date(u).toISOString() } };
  return p;
}
export function itemBlocks(item, items) {
  const B = []; const para = (t) => ({ object: 'block', type: 'paragraph', paragraph: { rich_text: chunk(t) } });
  B.push({ object: 'block', type: 'callout', callout: { rich_text: chunk('Mirrored from Learning Galaxy. Edit in Galaxy — changes made here are overwritten and never flow back. Galaxy ID: ' + item.id), icon: { type: 'emoji', emoji: '🪐' } } });
  for (const line of String(item.notes || '').split('\n')) { if (B.length >= 90) break; if (line.trim()) B.push(para(line)); }
  for (const l of item.links) if (B.length < 96 && /^https?:\/\//.test(l.url)) B.push({ object: 'block', type: 'bookmark', bookmark: { url: l.url } });
  const byId = core.byId(items);
  for (const r of item.rels) if (B.length < 99) B.push({ object: 'block', type: 'bulleted_list_item', bulleted_list_item: { rich_text: chunk(`${r.label} → ${byId.get(r.to) ? byId.get(r.to).title : '?'} (${r.to})`) } });
  return B.slice(0, 100);
}
const relHashOf = (parentPage, relatedPages) => createHash('sha256').update(JSON.stringify([parentPage || '', [...relatedPages].sort()])).digest('hex').slice(0, 16);

/* ---------- finding / creating the mirror section ---------- */
export async function resolveBook(notion, bookId) {
  if (bookId) return bookId.replace(/-/g, '');
  const r = await notion.request('POST', '/search', { query: "Arpith's Learning Galaxy Book", filter: { property: 'object', value: 'page' }, page_size: 25 });
  const hits = (r.results || []).filter((p) => { const t = Object.values(p.properties || {}).find((x) => x.type === 'title'); return t && norm(t.title.map((x) => x.plain_text).join('')) === BOOK_TITLE; });
  if (hits.length !== 1) throw Object.assign(new Error(hits.length ? 'More than one page is titled "Arpith\'s Learning Galaxy Book"; set NOTION_BOOK_PAGE_ID' : 'Could not find "Arpith\'s Learning Galaxy Book" — share it with the integration or set NOTION_BOOK_PAGE_ID'), { status: 424 });
  return hits[0].id.replace(/-/g, '');
}
async function children(notion, blockId) { const out = []; let cursor; do { const r = await notion.request('GET', `/blocks/${blockId}/children?page_size=100${cursor ? '&start_cursor=' + cursor : ''}`); out.push(...(r.results || [])); cursor = r.has_more ? r.next_cursor : null; } while (cursor); return out; }
export async function findSection(notion, bookId, sectionTitle = SECTION_TITLE) {
  const kids = await children(notion, bookId);
  const page = kids.find((b) => b.type === 'child_page' && b.child_page.title === sectionTitle) || kids.find((b) => b.type === 'child_page' && b.child_page.title === LEGACY_SECTION_TITLE);
  if (!page) return null;
  const inner = await children(notion, page.id);
  const db = inner.find((b) => b.type === 'child_database' && b.child_database.title === DB_TITLE) || inner.find((b) => b.type === 'child_database' && b.child_database.title === LEGACY_DB_TITLE);
  return { sectionId: page.id, dbId: db ? db.id : null };
}
const DB_PROPS = () => ({
  Name: { title: {} }, 'Galaxy ID': { rich_text: {} }, Type: { select: {} }, 'Parent ID': { rich_text: {} }, Path: { rich_text: {} }, Status: { select: {} },
  Progress: { number: { format: 'percent' } }, Tags: { multi_select: {} }, Pinned: { checkbox: {} }, Color: { select: {} }, Category: { select: {} }, Domain: { select: {} }, Notes: { rich_text: {} }, Links: { rich_text: {} },
  'Relations (label>ID)': { rich_text: {} }, 'Topic ref': { rich_text: {} }, Updated: { date: {} }, 'Archived in Galaxy': { checkbox: {} }, 'Content hash': { rich_text: {} }, 'Rel hash': { rich_text: {} },
});
export async function ensureSection(notion, bookId, sectionTitle = SECTION_TITLE) {
  const found = await findSection(notion, bookId, sectionTitle); let sectionId = found && found.sectionId, dbId = found && found.dbId, created = false;
  if (!sectionId) {
    const p = await notion.request('POST', '/pages', { parent: { page_id: bookId }, icon: { type: 'emoji', emoji: '🪐' }, properties: { title: { title: [{ type: 'text', text: { content: sectionTitle } }] } },
      children: [{ object: 'block', type: 'callout', callout: { icon: { type: 'emoji', emoji: 'ℹ️' }, rich_text: chunk('This section is a read-only mirror of the knowledge atlas in Learning Galaxy. Learning Galaxy is the source of truth: edits made here do not flow back and will be overwritten by the next mirror. Every row carries its stable Galaxy ID and Parent ID, so the hierarchy and cross-links can be rebuilt from a CSV or Markdown export.') } }] });
    sectionId = p.id; created = true;
  }
  if (!dbId) {
    const d = await notion.request('POST', '/databases', { parent: { type: 'page_id', page_id: sectionId }, title: [{ type: 'text', text: { content: DB_TITLE } }], properties: DB_PROPS() });
    dbId = d.id;
    await notion.request('PATCH', `/databases/${dbId}`, { properties: { Parent: { relation: { database_id: dbId, single_property: {} } }, Related: { relation: { database_id: dbId, single_property: {} } } } });
    created = true;
  }
  return { sectionId, dbId, created };
}
const plain = (arr) => (arr || []).map((x) => x.plain_text || (x.text && x.text.content) || '').join('');
/** Give a section/database made by an earlier version its current name (rename in place; ids, rows and links stay the same). */
export async function ensureTitles(notion, sec, sectionTitle = SECTION_TITLE) {
  const pg = await notion.request('GET', `/pages/${sec.sectionId}`); const t = Object.values(pg.properties || {}).find((x) => x.type === 'title');
  if (!t || plain(t.title) !== sectionTitle) await notion.request('PATCH', `/pages/${sec.sectionId}`, { icon: { type: 'emoji', emoji: '🌌' }, properties: { title: { title: [{ type: 'text', text: { content: sectionTitle } }] } } });
  const db = await notion.request('GET', `/databases/${sec.dbId}`);
  if (plain(db.title) !== DB_TITLE) await notion.request('PATCH', `/databases/${sec.dbId}`, { title: [{ type: 'text', text: { content: DB_TITLE } }] });
}
/** Databases created by an earlier version may lack newer columns: add what is missing (never removes or renames anything). */
export async function ensureColumns(notion, dbId) {
  const db = await notion.request('GET', `/databases/${dbId}`); const have = db.properties || {}; const want = DB_PROPS(); const add = {};
  for (const k of Object.keys(want)) if (!(k in have) && k !== 'Name') add[k] = want[k];
  if (Object.keys(add).length) await notion.request('PATCH', `/databases/${dbId}`, { properties: add });
  return Object.keys(add);
}
export async function loadExisting(notion, dbId) {
  const map = new Map(); let cursor;
  do {
    const r = await notion.request('POST', `/databases/${dbId}/query`, { page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) });
    for (const pg of r.results || []) {
      const gid = plain(pg.properties['Galaxy ID'] && pg.properties['Galaxy ID'].rich_text); if (!gid) continue;
      const prev = map.get(gid);
      if (prev && prev.created < pg.created_time) continue; // duplicates (should not happen): keep the oldest
      map.set(gid, { pageId: pg.id, created: pg.created_time, hash: plain(pg.properties['Content hash'] && pg.properties['Content hash'].rich_text), relHash: plain(pg.properties['Rel hash'] && pg.properties['Rel hash'].rich_text), archived: !!(pg.properties['Archived in Galaxy'] && pg.properties['Archived in Galaxy'].checkbox) });
    }
    cursor = r.has_more ? r.next_cursor : null;
  } while (cursor);
  return map;
}

/* ---------- plan ---------- */
export function buildPlan(items, existing) {
  const create = [], update = [], archive = [], restore = []; let unchanged = 0;
  const depth = (i) => core.pathOf(items, i.id).length;
  for (const it of [...items].sort((a, b) => depth(a) - depth(b) || (a.id < b.id ? -1 : 1))) {
    const ex = existing.get(it.id);
    if (!ex) create.push(it);
    else if (ex.hash !== contentHash(it, items)) update.push(it);
    else { unchanged++; if (ex.archived) restore.push(it); }
  }
  const ids = new Set(items.map((i) => i.id));
  for (const [gid, ex] of existing) if (!ids.has(gid) && !ex.archived) archive.push({ id: gid, pageId: ex.pageId });
  return { create, update, archive, restore, unchanged };
}

/* ---------- run ---------- */
/** items: normalized Atlas items. mode 'dry' = no writes at all. maxOps / deadline bound one invocation; call again while `remaining` > 0. */
/** Resolve the Book + mirror section, preferring ids remembered in `cache` ({get(title), set(title, {bookId, sectionId, dbId})}).
 *  Listing a large Book's children is slow (several seconds) and Notion search lags for new pages, so after the first run the ids are
 *  remembered (in the user's own Galaxy cloud row) and only one cheap GET verifies them. */
async function locate(notion, bookId, sectionTitle, cache, create) {
  const hit = cache && await cache.get(sectionTitle);
  if (hit && hit.dbId) {
    try { const d = await notion.request('GET', `/databases/${hit.dbId}`); if (!d.archived && !d.in_trash) return { ...hit, fromCache: true }; }
    catch (e) { if (![400, 404].includes(e.status)) throw e; /* stale id: fall through and look again */ }
  }
  const book = await resolveBook(notion, bookId);
  const sec = create ? await ensureSection(notion, book, sectionTitle) : await findSection(notion, book, sectionTitle);
  if (!sec) return { bookId: book, sectionId: null, dbId: null };
  const val = { bookId: book, sectionId: sec.sectionId, dbId: sec.dbId };
  if (cache && sec.dbId) await cache.set(sectionTitle, val);
  return val;
}
export async function mirror({ items, notion, bookId, mode = 'sync', maxOps = 10, deadlineMs = 8000, now = Date.now, sectionTitle = SECTION_TITLE, cache }) {
  const out = { ok: true, mode, counts: { create: 0, update: 0, archive: 0, unchanged: 0 }, remaining: 0, written: 0 };
  let sec = await locate(notion, bookId, sectionTitle, cache, mode !== 'dry');
  if (mode === 'dry') {
    const existing = sec && sec.dbId ? await loadExisting(notion, sec.dbId) : new Map();
    const plan = buildPlan(items, existing);
    return { ...out, counts: { create: plan.create.length, update: plan.update.length + plan.restore.length, archive: plan.archive.length, unchanged: plan.unchanged }, sectionExists: !!(sec && sec.dbId), section: sectionTitle };
  }
  await ensureColumns(notion, sec.dbId);
  await ensureTitles(notion, sec, sectionTitle);
  const existing = await loadExisting(notion, sec.dbId);
  const plan = buildPlan(items, existing);
  out.url = 'https://www.notion.so/' + sec.sectionId.replace(/-/g, '');
  const pageOf = new Map([...existing].map(([k, v]) => [k, v.pageId]));
  const w0 = now(); let ops = 0; const budget = () => ops < maxOps && (ops === 0 || now() - w0 < deadlineMs); // the clock starts at the first write; one op per call is always allowed so every call makes progress
  const touched = new Set();
  for (const it of plan.create) {
    if (!budget()) break;
    const props = itemProps(it, items); if (it.parent && pageOf.has(it.parent)) props.Parent = { relation: [{ id: pageOf.get(it.parent) }] };
    // the Parent relation is set at creation; with no cross-links there is nothing left for the relation pass to do
    const done = !it.rels.length && (!it.parent || !!props.Parent);
    const rh = done ? relHashOf(props.Parent ? pageOf.get(it.parent) : null, []) : '';
    if (done) props['Rel hash'] = rt(rh);
    const pg = await notion.request('POST', '/pages', { parent: { database_id: sec.dbId }, properties: props, children: itemBlocks(it, items) });
    pageOf.set(it.id, pg.id);
    existing.set(it.id, { pageId: pg.id, hash: contentHash(it, items), relHash: rh, archived: false }); touched.add(it.id); ops++; out.counts.create++;
  }
  for (const it of plan.update) {
    if (!budget()) break;
    const ex = existing.get(it.id);
    await notion.request('PATCH', `/pages/${ex.pageId}`, { properties: itemProps(it, items, false) });
    for (const b of await children(notion, ex.pageId)) await notion.request('DELETE', `/blocks/${b.id}`); // body is derived from Galaxy: replace it
    await notion.request('PATCH', `/blocks/${ex.pageId}/children`, { children: itemBlocks(it, items) });
    ex.hash = contentHash(it, items); touched.add(it.id); ops++; out.counts.update++;
  }
  for (const it of plan.restore) { if (!budget()) break; await notion.request('PATCH', `/pages/${existing.get(it.id).pageId}`, { properties: { 'Archived in Galaxy': { checkbox: false } } }); ops++; out.counts.update++; }
  for (const a of plan.archive) { if (!budget()) break; await notion.request('PATCH', `/pages/${a.pageId}`, { properties: { 'Archived in Galaxy': { checkbox: true } } }); ops++; out.counts.archive++; }
  // relations (Parent / Related) once the pages they point to exist; compared by hash so only changed rows are touched
  const byId = core.byId(items);
  for (const it of items) {
    const ex = existing.get(it.id); if (!ex || !pageOf.has(it.id)) continue;
    const parentPage = it.parent && byId.has(it.parent) ? pageOf.get(it.parent) : null;
    const rel = it.rels.map((r) => pageOf.get(r.to)).filter(Boolean); const uniq = [...new Set(rel)];
    const want = relHashOf(parentPage, uniq);
    const complete = (!it.parent || !byId.has(it.parent) || parentPage) && it.rels.every((r) => !byId.has(r.to) || pageOf.has(r.to));
    if (ex.relHash === want || !budget()) { if (ex.relHash !== want) out.remainingRel = (out.remainingRel || 0) + 1; continue; }
    await notion.request('PATCH', `/pages/${ex.pageId}`, { properties: { Parent: { relation: parentPage ? [{ id: parentPage }] : [] }, Related: { relation: uniq.map((id) => ({ id })) }, 'Rel hash': rt(want) } });
    ex.relHash = want; ops++; out.written++; if (!complete) out.remainingRel = (out.remainingRel || 0) + 1;
  }
  out.written += out.counts.create + out.counts.update + out.counts.archive;
  out.counts.unchanged = plan.unchanged;
  out.remaining = (plan.create.length - out.counts.create) + (plan.update.length - out.counts.update) + (plan.archive.length - out.counts.archive) + (out.remainingRel || 0);
  delete out.remainingRel;
  // once every item row exists, (re)build the readable layer: Books > chapters, Index, Export guide, hub intro (changed pages only)
  out.pages = 0;
  if (out.remaining === 0) { const b = await syncBooks({ notion, items, pageOf, hubId: sec.sectionId, canWrite: budget, wrote: () => { ops++; } }); out.pages = b.pages; out.written += b.pages; out.remaining += b.remaining; }
  return out;
}
