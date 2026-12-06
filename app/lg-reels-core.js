/* Learning Galaxy — Reels research format + knowledge-graph course (pure logic, no DOM, no network).
 *  1. Research format: the editable prompt, the answer shape, a forgiving parser/validator, and how a finished
 *     research turns into an Atlas item (stable id, category/subcategory, hashtags, links, prerequisite cross-links).
 *  2. Course: an ordered curriculum computed from the Atlas graph (prerequisite links first, then level, then category),
 *     filterable by hashtags. It is never stored: it is recomputed from the graph, so it always matches the graph.
 *  3. Courses → Atlas: plan items for the existing `courses` collection (append-only, idempotent).
 * Works in the browser (window.LGReels) and in Node (tests). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./lg-knowledge-core.js'));
  else root.LGReels = factory(root.LGKCore);
})(typeof self !== 'undefined' ? self : this, function (K) {
  'use strict';

  const LEVELS = ['basics', 'intermediate', 'advanced'];
  const KINDS = ['Tool', 'Tutorial', 'Workflow', 'Project', 'Paper / article', 'Course', 'Dataset', 'Prompt', 'Product', 'Inspiration', 'News', 'Idea', 'Other'];
  const SOURCE_TAGS = ['instagram', 'youtube', 'brain', 'course', 'captured', 'manual'];
  const str = (v, max = 4000) => (typeof v === 'string' ? v : v == null ? '' : String(v)).trim().slice(0, max);
  const list = (v, n, max) => (Array.isArray(v) ? v : typeof v === 'string' && v.trim() ? v.split(/\n|;/) : []).map((x) => str(typeof x === 'object' && x ? (x.text || x.point || x.title || JSON.stringify(x)) : x, max)).filter(Boolean).slice(0, n);
  const tagOf = (t) => String(t || '').toLowerCase().replace(/^#+/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);

  /* ---------------------------------------------------------------- 1. research format */
  const DEFAULT_INSTRUCTIONS = `You are helping me learn from an Instagram Reel I saved to my personal knowledge base.
- Work only from the Reel context below plus well-established knowledge. Never claim you watched the video.
- Say clearly what the Reel itself claims, and keep that separate from what is generally true.
- Explain it for someone who learns by building: intuition first, then the concrete steps.
- Suggest what I should learn before it (prerequisites) and what to learn next.
- Only list resources that are official docs, papers, repos or well-known courses you are sure exist.`;

  const FORMAT_SPEC = `Reply with ONE JSON object only (no markdown fences, no commentary) with exactly these keys:
{
 "title": "short lesson title (max 80 chars)",
 "summary": "2-3 sentences: what this is and why it matters",
 "said": ["what the Reel itself says, one point per item; [] if no caption/transcript was supplied"],
 "takeaways": ["3-6 key points to remember"],
 "next_steps": ["2-4 concrete things to do or learn next"],
 "prerequisites": ["names of concepts to know first, e.g. Transformers, Embeddings"],
 "resources": [{"label": "...", "url": "https://...", "why": "one line"}],
 "category": "one of: {CATEGORIES}",
 "subcategory": "one of: {SUBS}",
 "new_category": null,
 "new_subcategory": null,
 "level": "basics | intermediate | advanced",
 "kind": "one of: ${KINDS.join(', ')}",
 "hashtags": ["3-6 lowercase single words, e.g. rag, agents, finetuning"],
 "confidence": "low | medium | high",
 "access_note": "what you could not verify (e.g. no transcript supplied)"
}
Categories: ALWAYS fill "category" and "subcategory" with the closest existing ones. Leave "new_category" and "new_subcategory" null unless the topic clearly does not belong anywhere in YOUR KNOWLEDGE BASE TODAY (shown above). Then invent ONE: "new_subcategory": {"name": "short Title Case name in the same style as the existing ones", "under": "an existing category name", "keywords": ["3-6 lowercase words that would also catch related items later"]}, or, only if no existing category could hold it, also "new_category": {"name": "...", "keywords": ["..."]}.`;

  /** A short map of what the knowledge base holds, per category / subcategory, so the AI can fit a new item in or see a real gap. */
  function kbContext(items, tax, max = 1500) {
    const t = tax && tax.cats ? tax : K.taxonomy(null), all = (items || []).filter((i) => i.type !== 'area' && !(i.meta && i.meta.inbox)), by = new Map();
    for (const it of all) { const c = K.classify(all, it, t); const k = c.catName + '|' + (c.subName || ''); if (!by.has(k)) by.set(k, []); by.get(k).push(it.title); }
    const part = (name, arr) => (arr && arr.length ? `${name} (${arr.length}: ${arr.slice(0, 3).map((x) => String(x).slice(0, 36)).join(', ')})` : name);
    const lines = t.cats.map((c) => `- ${c.name}: ` + [part('general', by.get(c.name + '|'))].filter((x) => x !== 'general').concat(c.subs.map((s) => part(s.name, by.get(c.name + '|' + s.name)))).join('; '));
    const txt = `YOUR KNOWLEDGE BASE TODAY (${all.length} items; category: subcategories with item counts and examples):\n` + lines.join('\n');
    return txt.length > max ? txt.slice(0, max - 1) + '…' : txt;
  }
  function formatText(tax, items) { const L = taxonomyLists(tax); return (items ? kbContext(items, tax) + '\n\n' : '') + FORMAT_SPEC.replace('{CATEGORIES}', L.cats.join(' | ')).replace('{SUBS}', L.subs.join(' | ')); }
  function taxonomyLists(tax) {
    const t = tax && tax.cats ? tax : K.taxonomy(null);
    return { cats: t.cats.map((c) => c.name), subs: t.cats.flatMap((c) => c.subs.map((s) => `${s.name} (in ${c.name})`)) };
  }
  /** The messages sent to the model. `instructions` is the user-editable prefill; the reel context and the answer format are appended. */
  function researchMessages({ reel, instructions, taxonomy, items }) {
    const r = reel || {}, L = taxonomyLists(taxonomy);
    const ctx = [`Reel URL: ${str(r.url, 300)}`, r.title ? `My title for it: ${str(r.title, 200)}` : '', r.caption ? `Caption / transcript I supplied:\n${str(r.caption, 6000)}` : 'No caption or transcript was supplied.', r.notes ? `My context / what I want to know:\n${str(r.notes, 2000)}` : '', (r.resources || []).length ? `Links I attached:\n${r.resources.map((x) => `- ${x.label}: ${x.url}`).join('\n')}` : ''].filter(Boolean).join('\n\n');
    const fmt = (items ? kbContext(items, taxonomy) + '\n\n' : '') + FORMAT_SPEC.replace('{CATEGORIES}', L.cats.join(' | ')).replace('{SUBS}', L.subs.join(' | '));
    return [{ role: 'system', content: 'You turn saved learning content into structured study notes. You answer with strict JSON only.' }, { role: 'user', content: `${str(instructions, 3000) || DEFAULT_INSTRUCTIONS}\n\n=== REEL CONTEXT ===\n${ctx}\n\n=== ANSWER FORMAT ===\n${fmt}` }];
  }

  function parseJson(text) {
    let s = String(text || '').trim(); if (!s) return null;
    s = s.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
    const a = s.indexOf('{'), b = s.lastIndexOf('}'); if (a < 0 || b <= a) return null;
    try { return JSON.parse(s.slice(a, b + 1)); } catch (e) { /* try loosening trailing commas */ }
    try { return JSON.parse(s.slice(a, b + 1).replace(/,\s*([}\]])/g, '$1')); } catch (e) { return null; }
  }
  const byName = (tax, name) => { const q = tagOf(name); if (!q) return null; for (const c of tax.cats) { if (tagOf(c.name) === q || c.id === q) return { cat: c, sub: null }; for (const s of c.subs) if (tagOf(s.name) === q || s.id === q || tagOf(s.name.split(/[·(&]/)[0]) === q) return { cat: c, sub: s }; } return null; };
  /** Validate/normalise a model answer. Always returns {ok, result, problems}; unknown categories fall back to the word classifier. */
  function parseResearch(text, opts = {}) {
    const tax = opts.taxonomy && opts.taxonomy.cats ? opts.taxonomy : K.taxonomy(null), raw = typeof text === 'object' && text ? text : parseJson(text), problems = [];
    if (!raw || typeof raw !== 'object') return { ok: false, result: null, problems: ['The answer was not valid JSON.'] };
    const out = { title: str(raw.title, 120), summary: str(raw.summary, 1200), said: list(raw.said, 12, 400), takeaways: list(raw.takeaways, 8, 300), nextSteps: list(raw.next_steps || raw.nextSteps, 6, 300), prerequisites: list(raw.prerequisites, 8, 80), resources: [], category: '', subcategory: '', level: '', kind: '', hashtags: [], confidence: ['low', 'medium', 'high'].includes(String(raw.confidence).toLowerCase()) ? String(raw.confidence).toLowerCase() : 'low', accessNote: str(raw.access_note || raw.accessNote, 400) };
    if (!out.summary && !out.takeaways.length) problems.push('No summary or takeaways in the answer.');
    for (const r of Array.isArray(raw.resources) ? raw.resources : []) { const url = str(r && r.url, 500); if (K.isUrl(url) && !out.resources.some((x) => x.url === url)) out.resources.push({ label: str(r.label, 120) || url, url, why: str(r.why, 200) }); if (out.resources.length >= 10) break; }
    const grab = (o) => { if (typeof o === 'string') o = { name: o }; if (!o || typeof o !== 'object') return null; const name = str(o.name, 40); if (name.length < 2) return null; return { name, under: str(o.under || o.parent || o.category, 40), keywords: list(o.keywords, 6, 30).map((k) => k.toLowerCase().replace(/[^a-z0-9 +#.-]/g, '').trim()).filter((k) => k.length >= 2) }; };
    let nc = grab(raw.new_category || raw.newCategory), ns = grab(raw.new_subcategory || raw.newSubcategory || raw.newSub);
    const hit = byName(tax, raw.subcategory) || byName(tax, raw.category);
    if (hit) { out.category = hit.cat.id; out.subcategory = hit.sub ? hit.sub.id : ''; if (!hit.sub) { const c2 = byName(tax, raw.subcategory); if (c2 && c2.sub) out.subcategory = c2.sub.id; } }
    for (const [k, o] of [['nc', nc], ['ns', ns]]) { if (!o) continue; const ex = byName(tax, o.name); if (!ex) continue; out.category = ex.cat.id; if (ex.sub) out.subcategory = ex.sub.id; if (k === 'nc') nc = null; else ns = null; } // "new" but it already exists: use the existing one
    if (ns) { const u = byName(tax, ns.under); ns.under = u ? u.cat.name : nc ? nc.name : (tax.cats.find((x) => x.id === out.category) || {}).name || ''; }
    out.newCategory = nc; out.newSub = ns;
    if (!out.category) { const probe = K.makeItem({ title: out.title + ' ' + out.summary + ' ' + out.takeaways.join(' ') }, { now: 1 }); const c = K.classify([probe], probe, tax); out.category = (tax.cats.find((x) => x.name === c.catName) || {}).id || 'c-other'; out.subcategory = c.sub || ''; if (!nc && !ns) problems.push('Category was not recognised; guessed from the words.'); }
    out.level = LEVELS.includes(String(raw.level).toLowerCase()) ? String(raw.level).toLowerCase() : '';
    out.kind = KINDS.find((k) => k.toLowerCase() === String(raw.kind).toLowerCase()) || 'Other';
    out.hashtags = [...new Set((Array.isArray(raw.hashtags) ? raw.hashtags : typeof raw.hashtags === 'string' ? raw.hashtags.split(/[\s,]+/) : []).map(tagOf).filter((t) => t.length >= 2))].slice(0, 8);
    return { ok: !problems.some((p) => /valid JSON|No summary/.test(p)), result: out, problems };
  }

  const idSlug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 28) || 'new';
  /** The taxonomy (as stored in meta/atlasTaxonomy) with the result's proposed category / subcategory added. Pure.
   *  returns {changed, cats, category, subcategory, forceCategory, created:{cat?, sub?}} — ids are unique, the colour of a new category is one not used yet,
   *  and the new subcategory's keywords make future items of that kind land there by themselves. */
  function applyNewTaxonomy(result, tax) {
    const t = tax && tax.cats ? tax : K.taxonomy(null), r = result || {};
    const cats = t.cats.map((c) => ({ id: c.id, name: c.name, color: c.color, keywords: (c.keywords || []).slice(), subs: c.subs.map((x) => ({ id: x.id, name: x.name, keywords: (x.keywords || []).slice(), ...(x.color ? { color: x.color } : {}) })) }));
    const used = new Set(['other', ...cats.flatMap((c) => [c.id, ...c.subs.map((x) => x.id)])]), uniq = (base) => { let id = base.slice(0, 38), n = 2; while (used.has(id)) id = base.slice(0, 34) + '-' + n++; used.add(id); return id; };
    const nameIn = (n) => String(n || '').trim().toLowerCase(); const out = { changed: false, cats, category: r.category || '', subcategory: r.subcategory || '', forceCategory: false, created: {} };
    let parent = cats.find((c) => c.id === r.category) || null;
    if (r.newCategory && r.newCategory.name) {
      const ex = cats.find((c) => nameIn(c.name) === nameIn(r.newCategory.name));
      if (ex) parent = ex; else {
        const hue = (hex) => { const n = parseInt(String(hex).slice(1), 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255, mx = Math.max(r, g, b), d = mx - Math.min(r, g, b); if (!d) return 0; const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return (h * 60 + 360) % 360; };
        const dist = (a, b) => { const x = Math.abs(hue(a) - hue(b)); return Math.min(x, 360 - x); }, have = cats.map((c) => c.color).filter((x) => /^#[0-9a-f]{6}$/i.test(x));
        // the palette colour whose hue is furthest from every category you already have, so a new category is easy to tell apart
        const col = K.PALETTE.map((p) => p[1]).filter((x) => x !== '#9AA3C7' && x !== '#F2F5FF').map((x) => ({ x, d: have.length ? Math.min(...have.map((h) => dist(x, h))) : 360 })).sort((a, b) => b.d - a.d)[0].x;
        const c2 = { id: uniq('c-' + idSlug(r.newCategory.name)), name: r.newCategory.name, color: col, keywords: (r.newCategory.keywords || []).slice(0, 8), subs: [] }; cats.push(c2); parent = c2; out.created.cat = c2.name; out.changed = true; out.forceCategory = true;
      }
      out.category = parent.id; out.subcategory = '';
    }
    if (r.newSub && r.newSub.name) {
      const under = cats.find((c) => nameIn(c.name) === nameIn(r.newSub.under)) || parent || cats.find((c) => c.id === 'c-other') || cats[cats.length - 1];
      const ex = under.subs.find((x) => nameIn(x.name) === nameIn(r.newSub.name));
      if (ex) { out.category = under.id; out.subcategory = ex.id; out.forceCategory = false; }
      else { const x = { id: uniq(idSlug(r.newSub.name)), name: r.newSub.name, keywords: (r.newSub.keywords || []).slice(0, 8) }; under.subs.push(x); out.category = under.id; out.subcategory = x.id; out.created.sub = x.name; out.changed = true; out.forceCategory = false; }
    }
    return out;
  }
  /** An empty, editable result for when the AI cannot make sense of a link: the Reel's own text, a guessed category, everything else blank. */
  function blankResult(reel, tax) {
    const t = tax && tax.cats ? tax : K.taxonomy(null), r = reel || {}, text = [r.title, r.caption].filter(Boolean).join(' ');
    const probe = K.makeItem({ title: text || 'x' }, { now: 1 }), c = K.classify([probe], probe, t), cat = t.cats.find((x) => x.name === c.catName);
    return { title: str(r.title, 120), summary: str(r.caption, 1200), said: r.caption ? [str(r.caption, 400)] : [], takeaways: [], nextSteps: [], prerequisites: [], resources: (r.resources || []).filter((x) => K.isUrl(x.url)).map((x) => ({ label: x.label || x.url, url: x.url, why: '' })), category: cat ? cat.id : 'c-other', subcategory: c.sub || '', level: '', kind: 'Other', hashtags: [], confidence: 'low', accessNote: 'Filled in by hand.', newCategory: null, newSub: null, engine: 'manual', _n: 1 };
  }
  const safeId = (prefix, id) => (prefix + String(id).replace(/[^A-Za-z0-9_\-.~:@+]/g, '-')).slice(0, 200);
  const REELS_AREA = 'k-reels';
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  /** Plan what "Add to knowledge base" will write. Never mutates `items`; idempotent (the same reel always maps to the same item id).
   *  returns {create:[items], patch:[{id, rels}] (prerequisite links added onto EXISTING items), exists, id, matched:[titles]} */
  function toAtlasPlan(reel, result, items, opts = {}) {
    const itemId = safeId('k-reel-', reel.id), have = new Map((items || []).map((i) => [i.id, i])), create = [], patch = [];
    const edits = opts.edits || {}, r = Object.assign({}, result, edits);
    if (!have.has(REELS_AREA)) create.push(K.makeItem({ id: REELS_AREA, title: 'Reels & Clips', type: 'area', notes: 'Reels you saved and researched. Each one keeps its original link, what it said, resources, category and hashtags.', meta: { status: 'active', tags: ['instagram'] } }, { now: opts.now || Date.now() }));
    const tags = [...new Set(['instagram', r.level, ...(r.hashtags || [])].filter(Boolean).map(tagOf))];
    const notes = [r.summary, r.said.length ? 'WHAT THE REEL SAID\n' + r.said.map((x) => '• ' + x).join('\n') : '', r.takeaways.length ? 'KEY TAKEAWAYS\n' + r.takeaways.map((x) => '• ' + x).join('\n') : '', r.nextSteps.length ? 'NEXT STEPS\n' + r.nextSteps.map((x) => '• ' + x).join('\n') : '', r.prerequisites.length ? 'LEARN FIRST\n' + r.prerequisites.map((x) => '• ' + x).join('\n') : '', r.accessNote ? 'NOTE: ' + r.accessNote : '', `Source: Instagram Reel · ${r.engine === 'claude' ? 'researched by Claude Code' : r.engine === 'manual' ? 'written by hand' : 'researched by an AI model from your caption/notes (not from watching the video)'}.`].filter(Boolean).join('\n\n');
    const links = [{ label: 'Original Reel', url: reel.url }, ...(r.resources || []).filter((x) => x.keep !== false).map((x) => ({ label: x.label, url: x.url, why: x.why, ...(r.engine === 'claude' ? { src: 'claude' } : {}) }))];
    const domain = r.subcategory || (r.forceCategory && r.category ? r.category : '');
    const exists = have.get(itemId); const rels = [];
    const nodes = (items || []).filter((i) => i.type !== 'area' && i.id !== itemId);
    const matched = [];
    for (const p of r.prerequisites || []) { const q = norm(p); if (!q) continue; const m = nodes.find((i) => norm(i.title) === q) || nodes.find((i) => q.length > 3 && (norm(i.title).includes(q) || q.includes(norm(i.title))) && norm(i.title).length > 3); if (m && !matched.includes(m)) matched.push(m); }
    for (const m of matched) if (!m.rels.some((x) => x.to === itemId)) patch.push({ id: m.id, rels: m.rels.concat([{ to: itemId, label: 'prerequisite for' }]) });
    if (!exists) create.push(K.makeItem({ id: itemId, title: r.title || reel.title || 'Reel', type: 'topic', parent: REELS_AREA, order: (items || []).filter((i) => i.parent === REELS_AREA).length, notes, links, rels, igId: reel.id, meta: { status: 'idea', progress: 0, tags, domain } }, { now: opts.now || Date.now() }));
    return { create, patch, exists: !!exists, id: itemId, matched: matched.map((m) => m.title), notes, links, tags, domain };
  }

  /* share sheet → a reel to save */
  const IG = /https?:\/\/(?:www\.|m\.)?instagram\.com\/(?:[\w.]+\/)?(?:p|reel|reels|tv)\/[\w-]+/i;
  function shareToReel({ title, text, url } = {}) {
    const hay = [url, text, title].map((x) => String(x || '')).join(' '); const m = hay.match(IG); if (!m) return null;
    const u = m[0].replace(/^http:/, 'https:').replace('//m.', '//www.').replace('/reels/', '/reel/'); const code = (u.match(/\/(?:p|reel|reels|tv)\/([\w-]+)/) || [])[1] || '';
    const strip = (x) => String(x || '').replace(/\S*instagram\.com\S*/gi, ' ').replace(/https?:\/\/\S+/g, ' ').replace(/\s+/g, ' ').trim();
    const caption = strip(text), t = strip(title);
    return { url: u, code, title: (t && !/^instagram$/i.test(t) ? t : '') || caption.slice(0, 80) || 'Instagram Reel ' + code, caption: caption.length > 12 ? caption : '' };
  }

  /** Anything pasted/shared: find the first Instagram Reel/post or YouTube video/playlist in it.
   *  returns {kind:'instagram'|'youtube'|'playlist', url, id, pure} or null. pure = the text is basically just the link (safe to take over a capture box). */
  function classifyPaste(text) {
    const t = String(text || ''), urls = K.urlsIn(t), rest = t.replace(/\S*https?:\/\/\S+/g, ' ').replace(/\s+/g, ' ').trim().length;
    if (IG.test(t)) { const s = shareToReel({ text: t }); return s ? { kind: 'instagram', url: s.url, id: s.code, pure: urls.length <= 1 && rest <= 600 } : null; }
    for (const u of urls) { const k = K.linkKind(u); if (k.kind === 'youtube') return { kind: 'youtube', id: k.id, url: 'https://www.youtube.com/watch?v=' + k.id, pure: urls.length === 1 && rest <= 160 }; if (k.kind === 'playlist') return { kind: 'playlist', id: k.id, url: 'https://www.youtube.com/playlist?list=' + k.id, pure: urls.length === 1 && rest <= 160 }; }
    return null;
  }
  const VIDEOS_AREA = 'k-videos';
  /** What "paste a YouTube link" writes: one resource item under "Saved videos" (stable id, so pasting twice never duplicates, and a
   *  video already attached to any item is reported instead of copied). meta = {title, author} from YouTube's own oEmbed. */
  function toVideoPlan(p, meta, items, opts = {}) {
    const id = safeId(p.kind === 'playlist' ? 'k-ytpl-' : 'k-yt-', p.id), all = items || [], now = opts.now || Date.now();
    const dup = all.find((i) => i.id === id || (i.links || []).some((l) => { const k = K.linkKind(l.url); return k.id === p.id && (k.kind === 'youtube' || k.kind === 'playlist'); }));
    if (dup) return { create: [], exists: true, id: dup.id, existingTitle: dup.title };
    const create = [], title = str((meta && meta.title) || '', 200) || (p.kind === 'playlist' ? 'YouTube playlist' : 'YouTube video'), author = str((meta && meta.author) || '', 120);
    if (!all.some((i) => i.id === VIDEOS_AREA)) create.push(K.makeItem({ id: VIDEOS_AREA, title: 'Saved videos', type: 'area', notes: 'YouTube videos and playlists you pasted into Galaxy. Each keeps its link; its description and transcript are added later.', meta: { status: 'active', tags: ['youtube'] } }, { now }));
    create.push(K.makeItem({ id, title, type: 'resource', parent: VIDEOS_AREA, order: all.filter((i) => i.parent === VIDEOS_AREA).length, notes: `Saved from YouTube${author ? ' · ' + author : ''}.`, links: [{ label: title, url: p.url }], meta: { status: 'idea', progress: 0, tags: ['youtube', p.kind === 'playlist' ? 'playlist' : 'video'] } }, { now }));
    return { create, exists: false, id, title };
  }

  /* ---------------------------------------------------------------- 2. the course */
  const LEVEL_WORDS = [['advanced', /\b(advanced|internals?|scaling|distributed training|optimi[sz]ation|production|deep dive|research|state of the art|sota|mixture of experts|rlhf|quantiz\w*|kernels?)\b/i], ['basics', /\b(intro(duction)?|basics?|fundamentals?|beginner|getting started|overview|what is|101|primer|foundations?)\b/i]];
  const BEFORE = /prerequisite for|leads to|enables|unlocks|comes before|builds into/i, AFTER = /requires|depends on|builds on|needs|after|prerequisite:/i;
  const levelRank = (l) => (LEVELS.indexOf(l) < 0 ? 1 : LEVELS.indexOf(l));
  function levelOfItem(it) { for (const t of it.meta.tags) { const k = tagOf(t); if (LEVELS.includes(k)) return k; } const text = it.title; for (const [lv, re] of LEVEL_WORDS) if (re.test(text)) return lv; return ''; }

  /** Ordered lessons for the whole graph, then filtered by hashtags (OR inside a group, AND across groups).
   *  opts: {tags:[], taxonomy, includeDone:true}. Steps are numbered within the filtered list. */
  function buildCourse(items, opts = {}) {
    const tax = opts.taxonomy && opts.taxonomy.node ? opts.taxonomy : K.taxonomy(opts.taxonomy || null);
    const all = items || [], byIdMap = new Map(all.map((i) => [i.id, i]));
    const nodes = all.filter((i) => i.type !== 'area' && !i.meta.inbox);
    const ids = new Set(nodes.map((i) => i.id)), before = new Map(nodes.map((i) => [i.id, new Set()]));
    const edge = (a, b) => { if (a !== b && ids.has(a) && ids.has(b)) before.get(b).add(a); };
    for (const it of nodes) for (const r of it.rels) { if (BEFORE.test(r.label)) edge(it.id, r.to); else if (AFTER.test(r.label)) edge(r.to, it.id); }
    const catIdx = new Map(tax.cats.map((c, i) => [c.id, i]));
    const info = new Map(nodes.map((it) => { const c = K.classify(all, it, tax); const cat = tax.cats.find((x) => x.name === c.catName) || { id: 'c-other', name: 'Other' }; return [it.id, { cat, sub: c.sub, subName: c.subName, color: c.color, catRank: catIdx.has(cat.id) ? catIdx.get(cat.id) : 99 }]; }));
    // depth = longest prerequisite chain above the item
    const depth = new Map(), visiting = new Set();
    const dep = (id) => { if (depth.has(id)) return depth.get(id); if (visiting.has(id)) return 0; visiting.add(id); let d = 0; for (const p of before.get(id)) d = Math.max(d, dep(p) + 1); visiting.delete(id); depth.set(id, d); return d; };
    nodes.forEach((n) => dep(n.id));
    const level = new Map(nodes.map((n) => [n.id, levelOfItem(n) || LEVELS[Math.min(2, depth.get(n.id))]]));
    const prio = (a, b) => (levelRank(level.get(a.id)) - levelRank(level.get(b.id))) || (info.get(a.id).catRank - info.get(b.id).catRank) || (a.order - b.order) || String(a.title).localeCompare(String(b.title)) || (a.id < b.id ? -1 : 1);
    const left = new Map(nodes.map((n) => [n.id, new Set(before.get(n.id))])), order = [], placed = new Set();
    let pool = nodes.slice();
    while (pool.length) {
      const ready = pool.filter((n) => [...left.get(n.id)].every((p) => placed.has(p))).sort(prio);
      const pick = ready[0] || pool.slice().sort(prio)[0]; // a cycle: take the best remaining one and flag it
      order.push({ it: pick, cycle: !ready[0] }); placed.add(pick.id); pool = pool.filter((n) => n !== pick);
    }
    const hashtagsOf = (it) => { const s = new Set(it.meta.tags.map(tagOf).filter(Boolean)); const i = info.get(it.id); s.add(tagOf(i.cat.name)); if (i.sub) s.add(tagOf(i.sub)); s.add(level.get(it.id)); return s; };
    const groupOf = (t) => (LEVELS.includes(t) ? 'level' : SOURCE_TAGS.includes(t) ? 'from' : tax.cats.some((c) => tagOf(c.name) === t || c.subs.some((s) => s.id === t || tagOf(s.name) === t)) ? 'topic' : 'other');
    const lessonsAll = order.map(({ it, cycle }) => { const i = info.get(it.id), tags = [...hashtagsOf(it)]; return { id: it.id, title: it.title, level: level.get(it.id), cat: i.cat.name, catId: i.cat.id, sub: i.subName || '', color: i.color, tags, from: tags.filter((t) => SOURCE_TAGS.includes(t)), needs: [...before.get(it.id)].map((p) => ({ id: p, title: (byIdMap.get(p) || {}).title || '?' })), status: it.meta.status, progress: it.meta.progress, cycle, hasVideo: it.links.some((l) => ['youtube', 'vimeo'].includes(K.linkKind(l.url).kind)), links: it.links.length, notes: !!it.notes }; });
    const counts = new Map(); for (const l of lessonsAll) for (const t of l.tags) counts.set(t, (counts.get(t) || 0) + 1);
    const tags = [...counts].map(([tag, count]) => ({ tag, count, group: groupOf(tag) })).sort((a, b) => ['level', 'topic', 'from', 'other'].indexOf(a.group) - ['level', 'topic', 'from', 'other'].indexOf(b.group) || b.count - a.count || a.tag.localeCompare(b.tag));
    const sel = (opts.tags || []).map(tagOf).filter(Boolean), byGroup = {}; for (const t of sel) (byGroup[groupOf(t)] = byGroup[groupOf(t)] || []).push(t);
    const keep = (l) => Object.values(byGroup).every((g) => g.some((t) => l.tags.includes(t)));
    const shown = lessonsAll.filter(keep); const inShown = new Set(shown.map((l) => l.id));
    shown.forEach((l, n) => { l.step = n + 1; l.needs = l.needs.map((x) => ({ ...x, inCourse: inShown.has(x.id) })); });
    return { lessons: shown, total: lessonsAll.length, tags, selected: sel, cycles: lessonsAll.filter((l) => l.cycle).length };
  }
  const courseMarkdown = (c, title = 'My course') => `# ${title}\n\n` + c.lessons.map((l) => `${l.step}. **${l.title}** — ${l.level}, ${l.cat}${l.sub ? ' / ' + l.sub : ''}  ${l.tags.filter((t) => t !== l.level).map((t) => '#' + t).join(' ')}${l.needs.length ? '\n   - needs: ' + l.needs.map((n) => n.title).join(', ') : ''}`).join('\n') + '\n';

  /* ---------------------------------------------------------------- 3. existing courses → Atlas */
  const COURSES_AREA = 'k-courses';
  /** Plan Atlas items for the `courses` collection ({id: course}). Course → an area; each module → a topic, chained with
   *  "prerequisite for". Append-only: existing items are never changed except that missing video links are added. */
  function fromCourses(courses, existing = []) {
    const have = new Map(existing.map((i) => [i.id, i])), create = [], patch = [], now = Date.now();
    const entries = Object.entries(courses || {}).filter(([, c]) => c && (c.title || c.ask) && !c.hidden);
    if (entries.length && !have.has(COURSES_AREA)) create.push(K.makeItem({ id: COURSES_AREA, title: 'Courses', type: 'area', notes: 'Your Galaxy video courses. Each course is an area; each module is a lesson in order.', meta: { status: 'active', tags: ['course'] } }, { now }));
    entries.forEach(([cid, c], n) => {
      const kid = safeId('k-course-', cid), title = str(c.title || c.ask, 200);
      if (!have.has(kid)) create.push(K.makeItem({ id: kid, title, type: 'area', parent: COURSES_AREA, order: n, notes: str(c.goal || c.why || c.ask || '', 1500), meta: { status: 'active', tags: ['course'] } }, { now }));
      const mods = Array.isArray(c.modules) ? c.modules : [], mids = mods.map((m, i) => safeId('k-cmod-', cid + '-' + (m.id || i)));
      mods.forEach((m, i) => {
        const vids = (Array.isArray(m.videos) ? m.videos : []).map((v) => ({ label: str(v.title || v.t || 'Video', 150), url: str(v.url || (v.id ? 'https://www.youtube.com/watch?v=' + v.id : ''), 500), done: !!v.done })).filter((v) => K.isUrl(v.url));
        const links = vids.map((v) => ({ label: v.label, url: v.url })), mid = mids[i], cur = have.get(mid);
        const done = vids.filter((v) => v.done).length, progress = vids.length ? Math.round(done / vids.length * 100) : 0;
        if (cur) { const add = links.filter((l) => !cur.links.some((x) => x.url === l.url)); if (add.length) patch.push({ id: mid, links: cur.links.concat(add) }); return; }
        create.push(K.makeItem({ id: mid, title: str(m.t || m.title || 'Module ' + (i + 1), 200), type: 'topic', parent: kid, order: i, notes: [str(m.goal, 800), vids.length ? vids.length + ' video(s)' : ''].filter(Boolean).join('\n\n'), links, rels: i + 1 < mods.length ? [{ to: mids[i + 1], label: 'prerequisite for' }] : [], meta: { status: progress === 100 ? 'done' : progress > 0 ? 'active' : 'idea', progress, tags: ['course'] } }, { now }));
      });
    });
    return { create, patch };
  }

  return { kbContext, applyNewTaxonomy, blankResult, classifyPaste, toVideoPlan, VIDEOS_AREA, formatText, LEVELS, KINDS, SOURCE_TAGS, DEFAULT_INSTRUCTIONS, FORMAT_SPEC, REELS_AREA, COURSES_AREA, researchMessages, parseResearch, parseJson, toAtlasPlan, shareToReel, buildCourse, courseMarkdown, fromCourses, levelOfItem, tagOf, safeId };
});
