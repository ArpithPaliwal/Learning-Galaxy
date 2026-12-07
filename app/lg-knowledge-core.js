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

  /** What a link's `text` is: real captions, YouTube's auto captions, only the page description, or nothing available (so it is not retried). */
  const TEXT_KINDS = ['captions', 'auto captions', 'description', 'none', 'page'];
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
  const COLOR_MODES = ['category', 'subcategory', 'type', 'status', 'progress', 'tag', 'custom'];
  /* ---------- categories → subcategories (two levels, colour families) ----------
   * Main categories (AI, System design, DSA, Cloud & DevOps, …) each own subcategories (AI → LLMs, Agents, Vision, …).
   * A category has a base colour; its subcategories are shades of it unless given their own colour, so you can tell the
   * category at a glance and the subcategory on a closer look. Items are classified automatically from their words (built-in
   * rules + your own keywords), else they inherit from the nearest ancestor; `meta.domain` (a subcategory OR a category id) overrides.
   * The taxonomy is data: defaults below, your edits live in the cloud doc meta/atlasTaxonomy. */
  const R = (s) => new RegExp(s, 'i');
  const DEFAULT_TAXONOMY = { cats: [
    { id: 'c-ai', name: 'AI', color: '#6C8CFF', subs: [
      { id: 'ai', name: 'AI (general)' }, { id: 'llm', name: 'LLMs & transformers' }, { id: 'agents', name: 'Agents · RAG · prompting' }, { id: 'dl', name: 'Deep learning' },
      { id: 'ml', name: 'Machine learning' }, { id: 'vision', name: 'Vision & multimodal' }, { id: 'mlops', name: 'MLOps & evals' }, { id: 'math', name: 'Math & stats' }] },
    { id: 'c-sd', name: 'System design', color: '#FF5C73', subs: [
      { id: 'sysdesign', name: 'Scalability & distributed' }, { id: 'sd-data', name: 'Databases & storage' }, { id: 'sd-arch', name: 'Architecture & messaging' }] },
    { id: 'c-dsa', name: 'DSA', color: '#2EC4B6', subs: [{ id: 'dsa', name: 'Algorithms & problems' }, { id: 'ds', name: 'Data structures' }] },
    { id: 'c-cloud', name: 'Cloud & DevOps', color: '#38BDF8', subs: [{ id: 'cloud', name: 'Cloud platforms' }, { id: 'containers', name: 'Containers & Kubernetes' }, { id: 'devops', name: 'DevOps & CI/CD' }] },
    { id: 'c-swe', name: 'Software engineering', color: '#A3E635', subs: [{ id: 'backend', name: 'Backend & APIs' }, { id: 'web', name: 'Web & frontend' }] },
    { id: 'c-career', name: 'Career', color: '#FBBF24', subs: [{ id: 'career', name: 'Interviews & career' }] },
    { id: 'c-other', name: 'Other', color: '#9AA3C7', subs: [{ id: 'other', name: 'Other' }] },
  ] };
  /** Built-in word rules, most specific first (first match wins). */
  const RULES = [
    ['ds', R('\\b(data structures?|linked lists?|heaps?|tries?|trie|hash ?(maps?|tables?)|stacks?|queues?|binary trees?|bst|segment trees?|union[- ]find)\\b')],
    ['dsa', R('\\b(dsa|algorithms?|leetcode|binary search|graph (traversal|algorithms?)|dynamic programming|sorting|big[- ]?o|two pointers|sliding window|backtracking|recursion|greedy|bfs|dfs|dijkstra)\\b')],
    ['sd-data', R('(\\bdatabases?\\b|\\bsql\\b|postgres|mysql|mongodb|redis|shard|replication|cap theorem|consistency|indexing|\\bnosql\\b|storage)')],
    ['sd-arch', R('(microservices?|api gateway|design patterns?|event[- ]driven|message queues?|kafka|rabbitmq|\\bhld\\b|\\blld\\b|rate limit|pub ?/?sub|monolith)')],
    ['sysdesign', R('(system design|scalab|load balanc|caching|\\bcdn\\b|consistent hashing|distributed|high availability|fault toleran|latency|throughput)')],
    ['containers', R('(docker|kubernetes|\\bk8s\\b|helm|containers?)')],
    ['cloud', R('(\\baws\\b|\\bgcp\\b|azure|\\bcloud\\b|serverless|lambda|\\bs3\\b|netlify|vercel|cloudflare)')],
    ['devops', R('(devops|ci ?/?cd|terraform|github actions|linux|monitoring|observability|infrastructure as code)')],
    ['agents', R('(\\bagents?\\b|agentic|\\brag\\b|retrieval|tool use|function calling|prompt|\\bmcp\\b|langchain|langgraph|vector (db|database|search|store)|autonomous|guardrails?)')],
    ['llm', R('(\\bllms?\\b|transformers?|attention|\\bgpt|\\bbert\\b|tokeni[sz]|fine[- ]?tun|\\blora\\b|quantiz|embeddings?|language models?|\\brlhf\\b|foundation models?|context window)')],
    ['vision', R('(computer vision|\\bvision\\b|\\bimages?\\b|\\bcnn\\b|convolution|diffusion|multimodal|\\byolo\\b|segmentation|object detection|\\bocr\\b|\\bvideo\\b|\\bspeech\\b|\\bwhisper\\b)')],
    ['dl', R('(deep learning|neural|backprop|perceptron|\\brnns?\\b|recurrent|\\blstm\\b|gradient|pytorch|tensorflow|activation functions?|optimi[sz]er|\\bgan\\b|autoencoder)')],
    ['ml', R('(machine learning|regression|classification|clustering|random forest|\\bsvm\\b|xgboost|scikit|supervised|reinforcement|feature engineering|overfitting|cross[- ]validation|decision trees?)')],
    ['mlops', R('(mlops|model serving|inference|\\bvllm\\b|ml pipelines?|feature store|\\bevals?\\b|evaluation|benchmark)')],
    ['math', R('(linear algebra|calculus|probabilit|statistic|matri(x|ces)|\\bvectors?\\b|bayes|\\bmath\\b|information theory)')],
    ['backend', R('(backend|\\bapis?\\b|graphql|node\\.?js|django|fastapi|flask|express|\\borm\\b|\\bauth(entication|orization)?\\b|\\brest\\b)')],
    ['web', R('(frontend|\\breact\\b|\\bcss\\b|\\bhtml\\b|javascript|typescript|next\\.?js|\\bbrowsers?\\b|\\bdom\\b|web ?apps?)')],
    ['ai', R('(\\bai\\b|artificial intelligence|\\bagi\\b|alignment|ai safety)')],
    ['career', R('(interviews?|resume|career|\\bjobs?\\b|portfolio|salary|networking)')],
  ];
  const TAX_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
  function hexToHsl(hex) { const n = parseInt(hex.slice(1), 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2; let h = 0, s = 0; if (mx !== mn) { const d = mx - mn; s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn); h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; } return [h, s * 100, l * 100]; }
  /** n distinct shades of one base colour (same family: small hue drift, spread lightness). */
  function shades(base, n) { const [h, s, l] = hexToHsl(base); if (n <= 1) return [base.toUpperCase()]; const span = Math.min(30, 7 * n), mid = Math.max(58, Math.min(70, l)), out = [];
    for (let i = 0; i < n; i++) { const t = i / (n - 1); const L = Math.max(50, Math.min(82, mid - span / 2 + span * t)); const H = (h + (i % 2 ? 7 : -7) * Math.ceil(i / 2) / Math.max(1, n / 3) + 360) % 360; out.push(hsl2hex(Math.round(H), Math.max(55, Math.min(88, s)), Math.round(L))); } return out; }
  const strs = (a, n, m) => (Array.isArray(a) ? a : []).map((x) => String(x || '').trim().slice(0, m)).filter(Boolean).slice(0, n);
  /** Validate a stored taxonomy (or use the defaults). Unknown/invalid parts are dropped; an "other" subcategory always exists. */
  function cleanTaxonomy(raw) {
    const src = raw && Array.isArray(raw.cats) && raw.cats.length ? raw.cats : DEFAULT_TAXONOMY.cats; const seen = new Set(); const cats = [];
    for (const c of src.slice(0, 30)) { if (!c || !TAX_ID.test(String(c.id)) || seen.has(c.id)) continue; seen.add(c.id);
      const subs = []; for (const x of (Array.isArray(c.subs) ? c.subs : []).slice(0, 40)) { if (!x || !TAX_ID.test(String(x.id)) || seen.has(x.id)) continue; seen.add(x.id); subs.push({ id: x.id, name: String(x.name || x.id).slice(0, 60), ...(HEX.test(String(x.color || '')) ? { color: x.color.toUpperCase() } : {}), keywords: strs(x.keywords, 30, 60) }); }
      cats.push({ id: c.id, name: String(c.name || c.id).slice(0, 60), color: HEX.test(String(c.color || '')) ? c.color.toUpperCase() : '#9AA3C7', subs, keywords: strs(c.keywords, 30, 60) }); }
    if (!seen.has('other')) { const o = cats.find((c) => c.id === 'c-other'); if (o) o.subs.push({ id: 'other', name: 'Other', keywords: [] }); else cats.push({ id: 'c-other', name: 'Other', color: '#9AA3C7', subs: [{ id: 'other', name: 'Other', keywords: [] }], keywords: [] }); }
    return { cats };
  }
  const kwRe = (kw) => (kw.length ? new RegExp('(^|[^\\p{L}\\p{N}])(' + kw.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')($|[^\\p{L}\\p{N}])', 'iu') : null);
  const TAX_CACHE = new Map();
  /** Indexed taxonomy: {cats, node: Map(id → {id,name,color,cat,catName,catColor,general}), rules:[[id,re]]}. Memoized. */
  function taxonomy(raw) {
    const key = raw ? JSON.stringify(raw) : ''; if (TAX_CACHE.has(key)) return TAX_CACHE.get(key);
    const t = cleanTaxonomy(raw); const node = new Map(); const userRules = [];
    for (const c of t.cats) { const sh = shades(c.color, c.subs.length);
      node.set(c.id, { id: c.id, name: c.name, color: c.color, cat: c.id, catName: c.name, catColor: c.color, general: true });
      if (c.keywords.length) userRules.push([c.id, kwRe(c.keywords)]);
      c.subs.forEach((x, i) => { node.set(x.id, { id: x.id, name: x.name, color: x.color || sh[i], cat: c.id, catName: c.name, catColor: c.color, general: false }); if (x.keywords.length) userRules.push([x.id, kwRe(x.keywords)]); }); }
    const rules = [...userRules, ...RULES.filter(([id]) => node.has(id))];
    const out = { cats: t.cats, node, rules }; if (TAX_CACHE.size > 20) TAX_CACHE.clear(); TAX_CACHE.set(key, out); return out;
  }
  const match = (tax, text) => { for (const [id, re] of tax.rules) if (re && re.test(text)) return id; return ''; };
  /** Subcategory (or category, when only the category is known) of an item. Order: explicit → own title/tags → nearest ancestor → notes → 'other'. */
  function domainOf(items, item, raw) {
    const tax = raw && raw.node ? raw : taxonomy(raw); const m = items instanceof Map ? items : new Map((items || []).map((i) => [i.id, i]));
    const own = (x) => (x.meta.domain && tax.node.has(x.meta.domain) ? x.meta.domain : match(tax, x.title + ' ' + x.meta.tags.join(' ')));
    let d = own(item); if (d) return d;
    for (let p = m.get(item.parent), n = 0; p && n < 30; p = m.get(p.parent), n++) { d = own(p); if (d) return d; }
    return match(tax, String(item.notes || '').slice(0, 600)) || 'other';
  }
  /** {cat, sub, catName, subName, color, catColor} for an item. sub is null when only the category is known. */
  function classify(items, item, raw) { const tax = raw && raw.node ? raw : taxonomy(raw); const d = tax.node.get(domainOf(items, item, tax)) || tax.node.get('other');
    return { cat: d.cat, sub: d.general ? null : d.id, catName: d.catName, subName: d.general ? '' : d.name, color: d.color, catColor: d.catColor }; }
  // Back-compat views of the default taxonomy
  const DOMAINS = (() => { const t = taxonomy(null); return [...t.node.values()].filter((n) => !n.general).map((n) => ({ id: n.id, name: n.name, color: n.color, cat: n.cat })); })();
  const DOMAIN_BY = Object.fromEntries(DOMAINS.map((d) => [d.id, d]));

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
      links: (Array.isArray(r.links) ? r.links : []).filter((l) => l && isUrl(l.url)).map((l) => Object.assign({ label: str(l.label, 200), url: String(l.url).trim() }, l.src === 'claude' ? { src: 'claude' } : {}, l.why ? { why: str(l.why, 240) } : {}, l.desc ? { desc: str(l.desc, 800) } : {}, l.text ? { text: str(l.text, 8000) } : {}, TEXT_KINDS.includes(l.tk) ? { tk: l.tk } : {}, Number.isFinite(+l.tt) && +l.tt > 0 ? { tt: +l.tt } : {})),
      rels: (Array.isArray(r.rels) ? r.rels : []).filter((x) => x && x.to && str(x.label).trim()).map((x) => ({ to: String(x.to), label: str(x.label, MAX_LABEL).trim() })),
      meta: {
        status: STATUSES.includes(meta.status) ? meta.status : 'idea',
        progress: clamp(meta.progress, 0, 100),
        tags: (Array.isArray(meta.tags) ? meta.tags : []).map((t) => str(t, 60).trim()).filter(Boolean),
        pinned: !!meta.pinned,
        reviewed: Number.isFinite(+meta.reviewed) && meta.reviewed ? +meta.reviewed : 0,
        inbox: !!meta.inbox,
        color: HEX.test(String(meta.color || '')) ? String(meta.color).toUpperCase() : '',
        domain: TAX_ID.test(String(meta.domain || '')) ? String(meta.domain) : '',
        researched: Number.isFinite(+meta.researched) && meta.researched ? +meta.researched : 0,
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
  /** Search titles, notes, tags, link labels and the description/transcript saved with each link. Every query word must appear (AND). Title hits rank above note hits. */
  function search(items, q, opts = {}) {
    const words = tokens(q); if (!words.length) return [];
    const out = [];
    for (const it of items) {
      const title = it.title.toLowerCase(), notes = it.notes.toLowerCase();
      const tags = it.meta.tags.join(' ').toLowerCase(), links = it.links.map((l) => l.label).join(' ').toLowerCase();
      const vtxt = it.links.map((l) => ((l.desc || '') + ' ' + (l.text || ''))).join(' \n ').toLowerCase();
      let score = 0, titleHit = false, noteHit = false, videoHit = false, ok = true;
      for (const w of words) {
        const inT = title.includes(w), inN = notes.includes(w), inX = tags.includes(w) || links.includes(w), inV = !!vtxt && vtxt.includes(w);
        if (!inT && !inN && !inX && !inV) { ok = false; break; }
        if (inT) { score += title === w ? 12 : title.startsWith(w) ? 8 : 6; titleHit = true; }
        if (inN) { score += 2; noteHit = true; }
        if (inX) score += 1;
        if (inV) { score += 1; videoHit = true; }
      }
      if (!ok) continue;
      if (it.meta.pinned) score += 0.5;
      let snippet = '';
      if (noteHit) { const i = Math.max(0, notes.indexOf(words.find((w) => notes.includes(w)))); snippet = (i > 40 ? '…' : '') + it.notes.slice(Math.max(0, i - 40), i + 100).replace(/\s+/g, ' '); }
      const vOnly = videoHit ? words.find((x) => !title.includes(x) && !notes.includes(x) && vtxt.includes(x)) : null; // a word that only the video says
      if ((!snippet || vOnly) && videoHit) for (const l of it.links) { const t = ((l.desc || '') + ' ' + (l.text || '')), lo = t.toLowerCase(), w = vOnly || words.find((x) => lo.includes(x)); if (!w || !lo.includes(w)) continue; const i = lo.indexOf(w); snippet = (l.tk === 'page' ? '🌐 ' : '🎬 ') + (l.label || (l.tk === 'page' ? 'page' : 'video')) + ': ' + (i > 40 ? '…' : '') + t.slice(Math.max(0, i - 40), i + 100).replace(/\s+/g, ' '); break; }
      out.push({ id: it.id, score, titleHit, noteHit, videoHit, snippet });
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
    if ((m = u.match(/youtube\.com\/playlist\?(?:.*&)?list=([\w-]{10,})/))) return { kind: 'playlist', name: 'YouTube playlist', id: m[1], embed: 'https://www.youtube-nocookie.com/embed/videoseries?list=' + m[1] };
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
  function colorFor(it, mode = 'type', items, tax) {
    const type = TYPE_COLORS[it.type] || TYPE_COLORS.note;
    if (mode === 'category' || mode === 'subcategory' || mode === 'domain') { const c = classify(items || [it], it, tax); return mode === 'category' ? c.catColor : c.color; }
    if (mode === 'status') return STATUS_COLORS[it.meta.status] || TYPE_COLORS.note;
    if (mode === 'progress') return hsl2hex(Math.round((Math.max(0, Math.min(100, it.meta.progress)) / 100) * 130), 80, 58);
    if (mode === 'tag') return it.meta.tags.length ? PALETTE[hashStr(it.meta.tags[0].toLowerCase()) % (PALETTE.length - 1)][1] : TYPE_COLORS.note;
    if (mode === 'custom') return HEX.test(it.meta.color || '') ? it.meta.color.toUpperCase() : type;
    return type;
  }
  const colorName = (hex) => { const p = PALETTE.find(([, h]) => h.toLowerCase() === String(hex || '').toLowerCase()); return p ? p[0] : String(hex || ''); };

  /* ---------- full-screen card layout (deterministic force layout; pure) ---------- */
  /** Positions {id:{x,y}} for cards of size w×h. Hierarchy edges pull strongly, cross-links gently, cards repel (so they do not overlap). */
  function layoutCards(items, opts = {}) {
    const sp = Math.max(0.7, Math.min(2.5, opts.spread || 1)); const w = (opts.w || 168), h = (opts.h || 64), n = items.length; if (!n) return {};
    const m = new Map(items.map((i, k) => [i.id, k])); let seed = 1234567; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const depth = (it) => { let d = 0; for (let p = items[m.get(it.parent)], k = 0; p && k < 40; p = items[m.get(p.parent)], k++) d++; return d; };
    const R = Math.sqrt(n) * 110; const P = items.map((it, k) => { const a = (k / n) * Math.PI * 2 + rnd() * 0.3, r = R * (0.25 + 0.2 * depth(it) + rnd() * 0.3); return { x: Math.cos(a) * r, y: Math.sin(a) * r, vx: 0, vy: 0 }; });
    const E = []; items.forEach((it, a) => { if (it.parent && m.has(it.parent)) E.push([a, m.get(it.parent), 1]); it.rels.forEach((r) => { if (m.has(r.to) && r.to !== it.id) E.push([a, m.get(r.to), 0.25]); }); });
    const iters = opts.iterations || Math.max(120, Math.min(320, Math.round(60000 / n)));
    for (let t = 0; t < iters; t++) { const cool = 1 - t / iters;
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { let dx = P[j].x - P[i].x, dy = P[j].y - P[i].y; const ax = Math.abs(dx) / (w + 28), ay = Math.abs(dy) / (h + 28); const d2 = dx * dx + dy * dy + 0.01, d = Math.sqrt(d2);
        let f = 9000 * sp * sp / d2; if (ax < 1 && ay < 1) f += 2.2 * (1 - Math.min(ax, ay)); f *= cool * 0.9 + 0.1; dx /= d; dy /= d; P[i].vx -= dx * f; P[i].vy -= dy * f; P[j].vx += dx * f; P[j].vy += dy * f; }
      for (const [a, b, k] of E) { const dx = P[b].x - P[a].x, dy = P[b].y - P[a].y, d = Math.sqrt(dx * dx + dy * dy) + 0.01, L = (k === 1 ? w * 1.35 : w * 2.2) * sp, f = (d - L) * 0.035 * k * (cool * 0.8 + 0.2); P[a].vx += dx / d * f; P[a].vy += dy / d * f; P[b].vx -= dx / d * f; P[b].vy -= dy / d * f; }
      for (const p of P) { p.vx -= p.x * 0.0015; p.vy -= p.y * 0.0015; p.x += Math.max(-40, Math.min(40, p.vx)); p.y += Math.max(-40, Math.min(40, p.vy)); p.vx *= 0.55; p.vy *= 0.55; } }
    // final pass: no two cards may overlap (push apart along the axis of least penetration, a few rounds)
    const gx = w + 18 * sp + 10 * (sp - 1) * 4, gy = h + 14 * sp + 8 * (sp - 1) * 4;
    for (let r = 0; r < 80; r++) { let moved = false;
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const dx = P[j].x - P[i].x, dy = P[j].y - P[i].y, ox = gx - Math.abs(dx), oy = gy - Math.abs(dy);
        if (ox > 0 && oy > 0) { moved = true; if (oy < ox) { const m2 = (oy / 2 + 0.5) * (dy >= 0 ? 1 : -1); P[i].y -= m2; P[j].y += m2; } else { const m2 = (ox / 2 + 0.5) * (dx >= 0 ? 1 : -1); P[i].x -= m2; P[j].x += m2; } } }
      if (!moved) break; }
    return Object.fromEntries(items.map((it, k) => [it.id, { x: Math.round(P[k].x), y: Math.round(P[k].y) }]));
  }

  /** Group layout for “group by category”: lays out each group on its own, then packs the groups in rows.
   *  → {pos:{id:{x,y}}, regions:[{key,x,y,w,h,count}]} (x,y = top-left of the region). Deterministic. */
  function layoutGroups(items, groupOf, opts = {}) {
    const w = opts.w || 168, h = opts.h || 64, pad = opts.pad || 46, gap = opts.gap || 70, order = opts.order || [];
    const groups = new Map(); for (const it of items) { const k = groupOf(it); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(it); }
    const keys = [...groups.keys()].sort((a, b) => { const ia = order.indexOf(a), ib = order.indexOf(b); return (ia < 0 ? 1e9 : ia) - (ib < 0 ? 1e9 : ib) || groups.get(b).length - groups.get(a).length || String(a).localeCompare(String(b)); });
    const boxes = keys.map((k) => { const its = groups.get(k); const L = layoutCards(its, { ...opts, w, h }); const P = Object.values(L);
      const x0 = Math.min(...P.map((p) => p.x)) - w / 2 - pad, x1 = Math.max(...P.map((p) => p.x)) + w / 2 + pad, y0 = Math.min(...P.map((p) => p.y)) - h / 2 - pad - 26, y1 = Math.max(...P.map((p) => p.y)) + h / 2 + pad;
      return { key: k, L, x0, y0, w: x1 - x0, h: y1 - y0, count: its.length }; });
    const total = boxes.reduce((a, b) => a + b.w * b.h, 0), rowW = Math.max(...boxes.map((b) => b.w), Math.sqrt(total) * 1.6);
    const pos = {}, regions = []; let cx = 0, cy = 0, rowH = 0;
    for (const b of boxes) { if (cx > 0 && cx + b.w > rowW) { cx = 0; cy += rowH + gap; rowH = 0; }
      const dx = cx - b.x0, dy = cy - b.y0; for (const [id, p] of Object.entries(b.L)) pos[id] = { x: Math.round(p.x + dx), y: Math.round(p.y + dy) };
      regions.push({ key: b.key, x: Math.round(cx), y: Math.round(cy), w: Math.round(b.w), h: Math.round(b.h), count: b.count }); cx += b.w + gap; rowH = Math.max(rowH, b.h); }
    return { pos, regions };
  }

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

  return { layoutGroups, DEFAULT_TAXONOMY, taxonomy, cleanTaxonomy, classify, shades, DOMAINS, DOMAIN_BY, domainOf, layoutCards, HEX, TYPE_COLORS, STATUS_COLORS, PALETTE, COLOR_MODES, colorFor, colorName, suggestLinks, insights, fromTopics, TYPES, STATUSES, ID_RE, COLLECTION, REVIEW_DAYS, CSV_COLS, newId, makeItem, normalize, byId, childrenOf, pathOf, descendantIds, canMove, moveItem, deletionPatches, addRelation, removeRelation, incoming, relationCount, tokens, search, related, urlsIn, linkKind, isUrl, isDue, health, toBackup, parseBackup, mergeImport, toCSV, toMarkdown, flat, slug };
});
