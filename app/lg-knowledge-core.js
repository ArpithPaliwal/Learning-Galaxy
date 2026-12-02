/* Learning Galaxy — Knowledge core (pure logic, no DOM, no network).
 * One item = one place in a nested hierarchy (`parent`) + any number of labelled cross-links (`rels`).
 * Items live in the cloud-synced collection `knowledge` (doc id = stable item id, e.g. "k-transformers-a1b2c").
 * This file works in the browser (window.LGKCore) and in Node (tests, the Notion connector).
 * Every function takes a plain array of items [{id, title, type, parent, ...}] and returns new data or patches;
 * nothing here mutates its input, so the UI/store decides when to write. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LGKCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TYPES = ['area', 'topic', 'concept', 'resource', 'project', 'note'];
  const STATUSES = ['idea', 'active', 'paused', 'done'];
  const ID_RE = /^[A-Za-z0-9_\-.~:@+]{1,200}$/;
  const COLLECTION = 'knowledge';
  const REVIEW_DAYS = 7;
  const MAX_LABEL = 80;
  const HEX = /^#[0-9a-f]{6}$/i;
  const TYPE_COLORS = { area: '#FFB547', topic: '#5EC8FF', concept: '#B48CFF', resource: '#3DDC97', project: '#FF7A90', note: '#9AA3C7' };
  const STATUS_COLORS = { idea: '#B48CFF', active: '#5EC8FF', paused: '#FFB547', done: '#3DDC97' };
  const PALETTE = [['Red', '#FF5C73'], ['Amber', '#FFB547'], ['Yellow', '#F5E050'], ['Green', '#3DDC97'], ['Blue', '#5EC8FF'], ['Indigo', '#6C8CFF'], ['Purple', '#B48CFF'], ['Pink', '#FF7AC8'], ['Grey', '#9AA3C7'], ['White', '#F2F5FF']];
  const COLOR_MODES = ['type', 'status', 'progress', 'tag', 'custom'];

  const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 36) || 'item';
  const rid = (rnd = Math.random) => rnd().toString(36).slice(2, 7).padEnd(5, '0');
  const newId = (title, rnd) => 'k-' + slug(title) + '-' + rid(rnd);
  const clamp = (n, a, b) => Math.min(b, Math.max(a, Number.isFinite(+n) ? +n : a));
  const str = (v, max = 100000) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max);
  const isUrl = (u) => /^https?:\/\/\S+$/i.test(String(u || '').trim());

  /* ---------- shape ---------- */
  /** Coerce any stored/imported object into a valid item. Unknown fields are kept under `extra` so nothing is dropped. */
  function normalize(raw, id) {
    const r = raw || {};
    const known = new Set(['id', 'title', 'type', 'parent', 'order', 'notes', 'links', 'rels', 'meta', 'topicRef', 'created', 'updated']);
    const extra = {};
    for (const k of Object.keys(r)) if (!known.has(k)) extra[k] = r[k];
    const meta = r.meta && typeof r.meta === 'object' ? r.meta : {};
    const out = {
      id: id || r.id,
      title: str(r.title, 300) || 'Untitled',
      type: TYPES.includes(r.type) ? r.type : 'topic',
      parent: r.parent && r.parent !== (id || r.id) ? String(r.parent) : null,
      order: Number.isFinite(+r.order) ? +r.order : 0,
      notes: str(r.notes),
      links: (Array.isArray(r.links) ? r.links : []).filter((l) => l && isUrl(l.url)).map((l) => ({ label: str(l.label, 200), url: String(l.url).trim() })),
      rels: (Array.isArray(r.rels) ? r.rels : []).filter((x) => x && x.to && str(x.label).trim()).map((x) => ({ to: String(x.to), label: str(x.label, MAX_LABEL).trim() })),
      meta: {
        status: STATUSES.includes(meta.status) ? meta.status : 'idea',
        progress: clamp(meta.progress, 0, 100),
        tags: (Array.isArray(meta.tags) ? meta.tags : []).map((t) => str(t, 60).trim()).filter(Boolean),
        pinned: !!meta.pinned,
        reviewed: Number.isFinite(+meta.reviewed) && meta.reviewed ? +meta.reviewed : 0,
        inbox: !!meta.inbox,
        color: HEX.test(String(meta.color || '')) ? String(meta.color).toUpperCase() : '',
      },
      created: Number.isFinite(+r.created) && r.created ? +r.created : 0,
      updated: r.updated,
    };
    if (r.topicRef) out.topicRef = String(r.topicRef); // optional read-only pointer to an existing Galaxy topic
    if (Object.keys(extra).length) out.extra = extra;
    return out;
  }

  function makeItem(fields = {}, opts = {}) {
    const now = opts.now || Date.now();
    const id = fields.id || newId(fields.title, opts.rnd);
    if (!ID_RE.test(id)) throw new Error('Bad item id: ' + id);
    return Object.assign(normalize(fields, id), { id, created: fields.created || now });
  }

  /* ---------- hierarchy ---------- */
  const byId = (items) => new Map(items.map((i) => [i.id, i]));
  const cmpOrder = (a, b) => (a.order - b.order) || String(a.title).localeCompare(String(b.title)) || (a.id < b.id ? -1 : 1);

  /** Children of `parent` (null = top level). An item whose parent is missing (not synced yet / deleted) is shown at top level. */
  function childrenOf(items, parent) {
    const ids = new Set(items.map((i) => i.id));
    return items.filter((i) => (parent == null ? !i.parent || !ids.has(i.parent) : i.parent === parent)).sort(cmpOrder);
  }
  function pathOf(items, id) {
    const m = byId(items); const out = []; const seen = new Set(); let c = m.get(id);
    while (c && !seen.has(c.id)) { seen.add(c.id); out.unshift(c); c = c.parent ? m.get(c.parent) : null; }
    return out;
  }
  function descendantIds(items, id) {
    const out = new Set(); const stack = [id];
    while (stack.length) { const p = stack.pop(); for (const i of items) if (i.parent === p && !out.has(i.id) && i.id !== id) { out.add(i.id); stack.push(i.id); } }
    return out;
  }
  function canMove(items, id, parent) {
    const m = byId(items);
    if (!m.has(id)) return { ok: false, reason: 'unknown item' };
    if (parent != null && !m.has(parent)) return { ok: false, reason: 'unknown parent' };
    if (parent === id) return { ok: false, reason: 'an item cannot be its own parent' };
    if (parent != null && descendantIds(items, id).has(parent)) return { ok: false, reason: 'cannot move an item inside its own descendant' };
    return { ok: true };
  }
  /** Returns patches [{id, patch}] that put `id` under `parent` at `index` (default: last) and renumber the siblings. */
  function moveItem(items, id, parent, index) {
    const chk = canMove(items, id, parent); if (!chk.ok) throw new Error(chk.reason);
    const sibs = childrenOf(items, parent).filter((s) => s.id !== id);
    const at = index == null ? sibs.length : clamp(index, 0, sibs.length);
    const order = [...sibs.slice(0, at).map((s) => s.id), id, ...sibs.slice(at).map((s) => s.id)];
    const m = byId(items); const patches = [];
    order.forEach((sid, k) => {
      const cur = m.get(sid);
      if (sid === id) { if (cur.parent !== parent || cur.order !== k) patches.push({ id: sid, patch: { parent, order: k } }); }
      else if (cur.order !== k) patches.push({ id: sid, patch: { order: k } });
    });
    return patches;
  }
  /** Patches for deleting `id`: its children move up one level; cross-links pointing at it are removed. The caller deletes the doc. */
  function deletionPatches(items, id) {
    const m = byId(items); const it = m.get(id); if (!it) return [];
    const patches = [];
    const parent = it.parent && m.has(it.parent) ? it.parent : null;
    const top = childrenOf(items, parent).filter((s) => s.id !== id);
    const kids = childrenOf(items, id);
    kids.forEach((k, n) => patches.push({ id: k.id, patch: { parent, order: top.length + n } }));
    for (const o of items) if (o.id !== id && o.rels.some((r) => r.to === id)) patches.push({ id: o.id, patch: { rels: o.rels.filter((r) => r.to !== id) } });
    return patches;
  }

  /* ---------- relationships ---------- */
  function addRelation(items, from, to, label, opts = {}) {
    const m = byId(items); label = str(label, MAX_LABEL).trim();
    if (!m.has(from) || !m.has(to)) throw new Error('unknown item');
    if (from === to) throw new Error('an item cannot link to itself');
    if (!label) throw new Error('a relationship needs a label');
    const patches = [];
    const add = (a, b) => { const cur = m.get(a); if (!cur.rels.some((r) => r.to === b && r.label === label)) patches.push({ id: a, patch: { rels: [...cur.rels, { to: b, label }] } }); };
    add(from, to); if (opts.mutual) add(to, from);
    return patches;
  }
  function removeRelation(items, from, to, label) {
    const cur = byId(items).get(from); if (!cur) return [];
    const rels = cur.rels.filter((r) => !(r.to === to && (label == null || r.label === label)));
    return rels.length === cur.rels.length ? [] : [{ id: from, patch: { rels } }];
  }
  const incoming = (items, id) => items.flatMap((i) => i.rels.filter((r) => r.to === id).map((r) => ({ from: i.id, label: r.label })));
  const relationCount = (items, id) => (byId(items).get(id)?.rels.length || 0) + incoming(items, id).length;

  /* ---------- search ---------- */
  const STOP = new Set('the and for with that this from what how are you your about into over using use used have has had not but can will its their than then them they when where which who why was were been being also more most some such only other any all'.split(' '));
  const tokens = (q) => String(q || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  /** Search titles, notes, tags and link labels. Every query word must appear (AND). Title hits rank above note hits. */
  function search(items, q, opts = {}) {
    const words = tokens(q); if (!words.length) return [];
    const out = [];
    for (const it of items) {
      const title = it.title.toLowerCase(), notes = it.notes.toLowerCase();
      const tags = it.meta.tags.join(' ').toLowerCase(), links = it.links.map((l) => l.label).join(' ').toLowerCase();
      let score = 0, titleHit = false, noteHit = false, ok = true;
      for (const w of words) {
        const inT = title.includes(w), inN = notes.includes(w), inX = tags.includes(w) || links.includes(w);
        if (!inT && !inN && !inX) { ok = false; break; }
        if (inT) { score += title === w ? 12 : title.startsWith(w) ? 8 : 6; titleHit = true; }
        if (inN) { score += 2; noteHit = true; }
        if (inX) score += 1;
      }
      if (!ok) continue;
      if (it.meta.pinned) score += 0.5;
      let snippet = '';
      if (noteHit) { const i = Math.max(0, notes.indexOf(words.find((w) => notes.includes(w)))); snippet = (i > 40 ? '…' : '') + it.notes.slice(Math.max(0, i - 40), i + 100).replace(/\s+/g, ' '); }
      out.push({ id: it.id, score, titleHit, noteHit, snippet });
    }
    out.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
    return opts.limit ? out.slice(0, opts.limit) : out;
  }
  /** Items related to the given hits: linked, parent/children/siblings, shared tags, shared title words. */
  function related(items, hitIds, opts = {}) {
    const m = byId(items); const hit = new Set(hitIds); const sc = {}, why = {};
    const add = (id, pts, w) => { if (hit.has(id) || !m.has(id)) return; sc[id] = (sc[id] || 0) + pts; (why[id] = why[id] || []).push(w); };
    const words = new Set(); const name = (i) => i.title;
    for (const hid of hitIds.slice(0, 4)) {
      const h = m.get(hid); if (!h) continue;
      h.rels.forEach((r) => add(r.to, 3, `${r.label} · from “${name(h)}”`));
      incoming(items, hid).forEach((r) => add(r.from, 3, `“${name(h)}” is ${r.label} this`));
      if (h.parent && m.has(h.parent)) { add(h.parent, 2, `parent of “${name(h)}”`); childrenOf(items, h.parent).forEach((s) => add(s.id, 1.5, `sibling of “${name(h)}”`)); }
      childrenOf(items, hid).forEach((k) => add(k.id, 2, `child of “${name(h)}”`));
      items.forEach((o) => { if (o.id !== hid && o.meta.tags.some((t) => h.meta.tags.includes(t))) add(o.id, 1.5, 'shares a tag'); });
      tokens(h.title).filter((w) => w.length > 3 && !STOP.has(w)).forEach((w) => words.add(w));
    }
    words.forEach((w) => items.forEach((o) => { if ((o.title + ' ' + o.notes).toLowerCase().includes(w)) add(o.id, 1, `mentions “${w}”`); }));
    return Object.keys(sc).sort((a, b) => sc[b] - sc[a] || (a < b ? -1 : 1)).slice(0, opts.limit || 6).map((id) => ({ id, score: sc[id], why: [...new Set(why[id])] }));
  }

  /* ---------- suggestions + insights ---------- */
  const normText = (t) => ' ' + String(t || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ';
  /** Possible cross-links for one item: other items whose title is mentioned in its notes, items whose notes mention this
   *  item's title, and items sharing 2+ tags. Never suggests something already linked (either direction), itself, or its parent/child. */
  function suggestLinks(items, id, opts = {}) {
    const m = byId(items); const me = m.get(id); if (!me) return [];
    const linked = new Set([id, me.parent].filter(Boolean));
    me.rels.forEach((r) => linked.add(r.to)); incoming(items, id).forEach((r) => linked.add(r.from));
    items.forEach((o) => { if (o.parent === id) linked.add(o.id); });
    const mine = normText(me.title + ' ' + me.notes), myTitle = normText(me.title); const out = [];
    for (const o of items) {
      if (linked.has(o.id)) continue;
      const t = normText(o.title).trim(); let why = '';
      if (t.length >= 4 && !STOP.has(t) && mine.includes(' ' + t + ' ')) why = `your notes mention “${o.title}”`;
      else if (myTitle.trim().length >= 4 && normText(o.notes).includes(' ' + myTitle.trim() + ' ')) why = `“${o.title}” mentions this`;
      else { const shared = o.meta.tags.filter((x) => me.meta.tags.includes(x)); if (shared.length >= 2) why = 'shares tags ' + shared.map((x) => '#' + x).join(' '); }
      if (why) out.push({ id: o.id, why });
    }
    return out.slice(0, opts.limit || 5);
  }
  /** Read-only health picture of the atlas for the Insights panel. */
  function insights(items, now = Date.now()) {
    const hasKids = new Set(items.map((i) => i.parent).filter(Boolean));
    const linkedIds = new Set(); items.forEach((i) => i.rels.forEach((r) => { linkedIds.add(i.id); linkedIds.add(r.to); }));
    const orphans = items.filter((i) => !i.meta.inbox && !hasKids.has(i.id) && !linkedIds.has(i.id) && !i.topicRef && i.type !== 'area');
    const hubs = items.map((i) => ({ id: i.id, n: relationCount(items, i.id) + items.filter((k) => k.parent === i.id).length })).filter((h) => h.n >= 3).sort((a, b) => b.n - a.n || (a.id < b.id ? -1 : 1)).slice(0, 5);
    const due = items.filter((i) => isDue(i, now));
    const inboxId = (items.find((i) => i.meta.inbox) || {}).id;
    return { total: items.length, links: items.reduce((n, i) => n + i.rels.length, 0), orphans: orphans.map((i) => i.id), hubs, due: due.map((i) => i.id), inbox: inboxId ? items.filter((i) => i.parent === inboxId).length : 0 };
  }

  /* ---------- starting from the Brain (opt-in, read-only on topics) ---------- */
  const safeId = (prefix, id) => (prefix + String(id).replace(/[^A-Za-z0-9_\-.~:@+]/g, '-')).slice(0, 200);
  /** Plan Atlas items for existing Brain categories/topics. Idempotent (deterministic ids), never touches the topics themselves:
   *  each created item only POINTS at its topic (topicRef). Prerequisites become "prerequisite for" cross-links. */
  function fromTopics(topics, categories, existing = []) {
    const have = new Set(existing.map((i) => i.id)); const create = [];
    const cats = Object.entries(categories || {}).filter(([, c]) => c && !c.hidden);
    const catId = (id) => safeId('k-cat-', id);
    cats.forEach(([id, c], n) => { const kid = catId(id); if (!have.has(kid)) create.push(makeItem({ id: kid, title: c.name || id, type: 'area', order: n, meta: { status: 'active', tags: ['brain'] } })); });
    const tl = Object.entries(topics || {}).filter(([, t]) => t && !t.hidden && t.title);
    const tid = (id) => safeId('k-topic-', id); const exists = new Set([...have, ...create.map((i) => i.id), ...tl.map(([id]) => tid(id))]);
    const known = new Set(cats.map(([id]) => catId(id)));
    tl.forEach(([id, t], n) => {
      const kid = tid(id); if (have.has(kid)) return;
      const status = t.status === 'learned' ? 'done' : t.status === 'learning' ? 'active' : t.status === 'suggested' ? 'idea' : 'paused';
      const rels = (t.prereqs || []).map((p) => ({ to: tid(p), label: 'prerequisite for' })).filter((r) => exists.has(r.to)).map((r) => ({ to: kid, label: r.label, from: r.to }));
      create.push(Object.assign(makeItem({ id: kid, title: t.title, type: 'topic', parent: known.has(catId(t.cat)) ? catId(t.cat) : null, order: n, notes: t.why || '', topicRef: id, meta: { status, progress: t.status === 'learned' ? 100 : 0, tags: ['brain'] } }), { _pre: rels }));
    });
    // move each prerequisite link onto the prerequisite item (direction: prerequisite → this topic)
    const byNew = new Map(create.map((i) => [i.id, i]));
    for (const it of create) { for (const r of it._pre || []) { const src = byNew.get(r.from) || null; if (src && !src.rels.some((x) => x.to === it.id)) src.rels.push({ to: it.id, label: 'prerequisite for' }); } delete it._pre; }
    return create;
  }

  /* ---------- links ---------- */
  const urlsIn = (text) => [...new Set((String(text || '').match(/https?:\/\/[^\s<>"')]+/g) || []).map((u) => u.replace(/[.,;:!?]+$/, '')))];
  /** Classify a URL for previews. `embed` is an iframe URL for providers that allow it. */
  function linkKind(url) {
    const u = String(url || ''); let m;
    if ((m = u.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{11})/))) return { kind: 'youtube', name: 'YouTube', id: m[1], thumb: 'https://i.ytimg.com/vi/' + m[1] + '/hqdefault.jpg', embed: 'https://www.youtube-nocookie.com/embed/' + m[1] };
    if ((m = u.match(/instagram\.com\/(p|reel|reels|tv)\/([\w-]+)/))) return { kind: 'instagram', name: 'Instagram', id: m[2], embed: 'https://www.instagram.com/' + (m[1] === 'reels' ? 'reel' : m[1]) + '/' + m[2] + '/embed' };
    if ((m = u.match(/instagram\.com\/([\w.]+)\/?(?:\?|$)/))) return { kind: 'instagram', name: 'Instagram', id: m[1], profile: true, embed: 'https://www.instagram.com/' + m[1] + '/embed' };
    if (/(^|\/\/)(www\.)?(twitter|x)\.com\//.test(u)) return { kind: 'twitter', name: 'X / Twitter' };
    if (/tiktok\.com/.test(u)) return { kind: 'tiktok', name: 'TikTok' };
    if (/vimeo\.com/.test(u)) return { kind: 'vimeo', name: 'Vimeo' };
    if (/spotify\.com/.test(u)) return { kind: 'spotify', name: 'Spotify' };
    let host = ''; try { host = new URL(u).hostname.replace(/^www\./, ''); } catch (e) { /* not a URL */ }
    return { kind: 'web', name: host || 'Link' };
  }

  /* ---------- colour coding ---------- */
  function hsl2hex(h, s, l) { s /= 100; l /= 100; const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l), f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))); return '#' + [f(0), f(8), f(4)].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('').toUpperCase(); }
  const hashStr = (t) => { let h = 0; for (const c of String(t)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
  /** One colour per item for the chosen coding: type | status | progress (red→green) | tag (first tag) | custom (own colour, type as fallback). Always #RRGGBB. */
  function colorFor(it, mode = 'type') {
    const type = TYPE_COLORS[it.type] || TYPE_COLORS.note;
    if (mode === 'status') return STATUS_COLORS[it.meta.status] || TYPE_COLORS.note;
    if (mode === 'progress') return hsl2hex(Math.round((Math.max(0, Math.min(100, it.meta.progress)) / 100) * 130), 80, 58);
    if (mode === 'tag') return it.meta.tags.length ? PALETTE[hashStr(it.meta.tags[0].toLowerCase()) % (PALETTE.length - 1)][1] : TYPE_COLORS.note;
    if (mode === 'custom') return HEX.test(it.meta.color || '') ? it.meta.color.toUpperCase() : type;
    return type;
  }
  const colorName = (hex) => { const p = PALETTE.find(([, h]) => h.toLowerCase() === String(hex || '').toLowerCase()); return p ? p[0] : String(hex || ''); };

  /* ---------- review ---------- */
  const isDue = (it, now = Date.now()) => it.meta.status !== 'done' && !it.meta.inbox && now - (it.meta.reviewed || 0) > REVIEW_DAYS * 864e5;

  /* ---------- integrity ---------- */
  /** Read-only report. Sync can deliver a child before its parent, so "missing parent" is expected briefly; nothing here edits data. */
  function health(items) {
    const m = byId(items); const problems = [];
    for (const i of items) {
      if (i.parent && !m.has(i.parent)) problems.push({ id: i.id, kind: 'missing-parent', parent: i.parent });
      const seen = new Set([i.id]); let c = i.parent ? m.get(i.parent) : null;
      while (c) { if (seen.has(c.id)) { problems.push({ id: i.id, kind: 'cycle' }); break; } seen.add(c.id); c = c.parent ? m.get(c.parent) : null; }
      for (const r of i.rels) if (!m.has(r.to)) problems.push({ id: i.id, kind: 'dangling-relation', to: r.to });
    }
    return problems;
  }

  /* ---------- export / backup / import ---------- */
  const BACKUP_FORMAT = 'learning-galaxy-knowledge';
  function toBackup(items, extra = {}) {
    return JSON.stringify(Object.assign({ format: BACKUP_FORMAT, version: 1, exportedAt: new Date().toISOString(), count: items.length, items }, extra), null, 2);
  }
  function parseBackup(text) {
    let j; try { j = JSON.parse(text); } catch (e) { return { items: [], errors: ['not valid JSON'] }; }
    const arr = Array.isArray(j) ? j : j && Array.isArray(j.items) ? j.items : null;
    if (!arr) return { items: [], errors: ['no items array'] };
    const items = [], errors = [];
    arr.forEach((r, n) => { if (!r || !ID_RE.test(String(r.id || ''))) errors.push(`item #${n + 1}: missing or invalid id`); else items.push(Object.assign(normalize(r, String(r.id)), { updated: r.updated, created: r.created || 0 })); });
    return { items, errors };
  }
  const tms = (u) => (typeof u === 'number' ? u : Date.parse(u) || 0);
  /** Non-destructive import plan. New ids are created. For an existing id the newer copy wins, and when an incoming copy
   *  replaces a different local one, the local version is kept as a "(previous)" copy so nothing is silently lost. */
  function mergeImport(existing, incoming, opts = {}) {
    const m = byId(existing); const plan = { create: [], update: [], keep: [], skipped: [] };
    for (const inc of incoming) {
      const cur = m.get(inc.id);
      if (!cur) { plan.create.push(inc); continue; }
      const same = JSON.stringify(strip(cur)) === JSON.stringify(strip(inc));
      if (same) { plan.skipped.push({ id: inc.id, reason: 'identical' }); continue; }
      if (tms(inc.updated) > tms(cur.updated)) {
        const copy = Object.assign({}, cur, { id: (opts.rnd ? 'prev-' : 'prev-') + cur.id.slice(0, 150) + '-' + rid(opts.rnd), title: '(previous) ' + cur.title, parent: cur.parent, rels: [], meta: Object.assign({}, cur.meta, { pinned: false, inbox: false }) });
        plan.update.push(inc); plan.keep.push(copy);
      } else plan.skipped.push({ id: inc.id, reason: 'local copy is newer' });
    }
    return plan;
  }
  function strip(i) { const o = Object.assign({}, i); delete o.updated; delete o.created; return o; }

  const csvCell = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  function flat(items) { const out = []; (function walk(p) { childrenOf(items, p).forEach((k) => { out.push(k); walk(k.id); }); })(null); return out; }
  const iso = (u) => { const t = tms(u); return t ? new Date(t).toISOString() : ''; };
  const CSV_COLS = ['Name', 'Galaxy ID', 'Type', 'Parent Galaxy ID', 'Path', 'Status', 'Progress', 'Pinned', 'Tags', 'Notes', 'Links', 'Relations (label>Galaxy ID)', 'Updated'];
  function toCSV(items) {
    const rows = flat(items).map((x) => [x.title, x.id, x.type, x.parent || '', pathOf(items, x.id).map((a) => a.title).join(' / '), x.meta.status, x.meta.progress, x.meta.pinned ? 'yes' : '', x.meta.tags.join(', '), x.notes, x.links.map((l) => (l.label ? l.label + ' | ' : '') + l.url).join('\n'), x.rels.map((r) => r.label + '>' + r.to).join('; '), iso(x.updated)]);
    return '\ufeff' + [CSV_COLS, ...rows].map((r) => r.map(csvCell).join(',')).join('\n');
  }
  function toMarkdown(items) {
    const m = byId(items); const L = ['# Galaxy Knowledge', '', '> Source of truth: Learning Galaxy. IDs are stable; relations read “label → title `id`”.', ''];
    (function walk(p, d) {
      childrenOf(items, p).forEach((x) => {
        const ind = '  '.repeat(d);
        L.push(`${ind}- **${x.title}** \`${x.id}\` _(${x.type}, ${x.meta.status}, ${x.meta.progress}%)_`);
        x.notes.split('\n').filter(Boolean).forEach((n) => L.push(`${ind}  - ${n}`));
        x.links.forEach((l) => L.push(`${ind}  - 🔗 [${l.label || l.url}](${l.url})`));
        x.rels.forEach((r) => L.push(`${ind}  - ⇄ ${r.label} → ${m.get(r.to) ? m.get(r.to).title : '?'} \`${r.to}\``));
        walk(x.id, d + 1);
      });
    })(null, 0);
    return L.join('\n');
  }

  return { HEX, TYPE_COLORS, STATUS_COLORS, PALETTE, COLOR_MODES, colorFor, colorName, suggestLinks, insights, fromTopics, TYPES, STATUSES, ID_RE, COLLECTION, REVIEW_DAYS, CSV_COLS, newId, makeItem, normalize, byId, childrenOf, pathOf, descendantIds, canMove, moveItem, deletionPatches, addRelation, removeRelation, incoming, relationCount, tokens, search, related, urlsIn, linkKind, isUrl, isDue, health, toBackup, parseBackup, mergeImport, toCSV, toMarkdown, flat, slug };
});
