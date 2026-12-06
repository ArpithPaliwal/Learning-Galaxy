/* Learning Galaxy — Agent tools bound to the live app (window.LGAgent). The protocol, validation and loop live in lg-agent-core.js;
 * this file only declares WHAT an agent can read and change. Every capability of the app is one typed tool; anything else falls back to
 * `app_action` (the older Jarvis actions), so an agent can operate the whole Galaxy: plan, courses, topics/Brain, tasks, Atlas, research, jobs.
 * Jarvis calls LGAgent.ask(); a headless twin of the data tools for Hermes/Claude Code is scripts/galaxy-tools.mjs. */
(function () {
  'use strict';
  const AC = window.LGAgentCore, H = () => window.LGHost, KC = () => window.LGKCore, AT = () => window.LGAtlas && window.LGAtlas.api;
  if (!AC) return;
  const clip = AC.clip;
  const atlasReady = () => { const a = AT(); if (!a) throw new Error('Atlas is not loaded yet. Open the Atlas tab once.'); a.refresh && a.refresh(); return a; };
  const items = () => (window.LGAtlas && window.LGAtlas.items) || [];
  const brief = (x) => ({ id: x.id, title: clip(x.title, 80), type: x.type, parent: x.parent || null, status: x.meta && x.meta.status, progress: x.meta && x.meta.progress });
  const atlasRef = (ref) => { const r = AC.resolveRef(items(), ref, { what: 'Atlas item' }); if (r.error) throw Object.assign(new Error(r.error), { candidates: r.candidates }); return r.item; };
  const wrapRef = (fn) => (a, c) => { try { return fn(a, c); } catch (e) { if (e.candidates) return { ok: false, error: e.message, candidates: e.candidates }; throw e; } };
  const legacy = async (obj) => { const done = await H().runActions([obj]); if (!done.length) return { ok: false, error: 'The app did not accept this action.', hint: 'Check the ids/titles with search or list.' }; return done.join('; '); };
  const lib = (kind) => { const col = { topic: 'topics', course: 'courses', task: 'tasks', path: 'paths', problem: 'problems', research: 'research', category: 'categories' }[kind]; return [...H().C(col).values()]; };
  const KINDS = 'topic|course|task|path|problem|category';
  const lite = (kind, x) => kind === 'course' ? { id: x.id, title: clip(x.title || x.ask, 80), status: x.status } : kind === 'task' ? { id: x.id, title: clip(x.title, 80), due: x.due || '', done: !!x.done } : kind === 'category' ? { id: x.id, title: x.name } : { id: x.id, title: clip(x.title || x.name || x.q, 80), status: x.status, cat: x.cat };

  /* ---------- meaning search over everything (falls back to words + concepts when the model is off/not ready) ---------- */
  const SEM = () => window.LGSemantic;
  function allDocs(kinds) { const want = kinds && kinds.length ? kinds : ['atlas', 'topic', 'course', 'task', 'path'], out = [];
    if (want.includes('atlas')) for (const x of items()) out.push({ id: 'atlas:' + x.id, kind: 'atlas', ref: x, text: SEM() ? SEM().core.itemText(x) : x.title + '. ' + x.notes });
    for (const k of ['topic', 'course', 'task', 'path']) if (want.includes(k)) for (const x of lib(k)) if (!x.hidden) out.push({ id: k + ':' + x.id, kind: k, ref: x, text: [x.title || x.ask || x.name, x.why, x.summary, typeof x.explain === 'string' ? x.explain.slice(0, 300) : ''].filter(Boolean).join('. ') });
    return out; }
  async function findAnything(query, kinds, limit) { const docs = allDocs(kinds); const by = new Map(docs.map((d) => [d.id, d]));
    const r = SEM() ? await SEM().search(query, docs, { limit, wait: 4000 }) : { mode: 'words', results: window.LGSemCore ? window.LGSemCore.rank(query, docs, { limit }) : [] };
    return { mode: r.mode, results: r.results.map((x) => { const d = by.get(x.id); return { kind: d.kind, ...(d.kind === 'atlas' ? brief(d.ref) : lite(d.kind, d.ref)), match: x.why, score: x.score }; }) }; }

  /* ---------- navigation: every place in the app has a name (and aliases) ---------- */
  const tabBtn = (t) => document.querySelector(`#tabs [data-tab="${t}"]`);
  const clickSel = (sel, after) => () => { const b = document.querySelector(sel); if (!b) return { ok: false, error: 'That control is not on screen right now.', hint: 'Open its screen first (e.g. open "atlas").' }; b.click(); return after || 'opened'; };
  const atlasThen = (fn) => async () => { H().setTab('atlas'); await new Promise((r) => setTimeout(r, 350)); return fn(); };
  const lib2 = (sub) => () => legacy({ type: 'open', screen: 'library', sub });
  const PLACES = [
    ['today', 'today home dashboard plan', () => { H().setTab('today'); return 'opened Today'; }],
    ['brain', 'brain skill map galaxy kanban topics graph 3d brain', () => { H().setTab('galaxy'); return 'opened Brain'; }],
    ['radar', 'radar news feed updates', () => { H().setTab('radar'); return 'opened Radar'; }],
    ['courses', 'courses videos learning courses', () => legacy({ type: 'open', screen: 'courses' })],
    ['library', 'library', () => { H().setTab('library'); return 'opened Library'; }],
    ['library topics', 'topics list', lib2('topics')], ['library paths', 'paths kits roadmaps', lib2('paths')], ['library research', 'research reports', lib2('research')],
    ['library dsa', 'dsa problems leetcode practice', lib2('dsa')], ['library news', 'news articles', lib2('news')], ['library tasks', 'tasks todo to-do list', lib2('tasks')],
    ['library buckets', 'buckets collections', lib2('buckets')], ['library instagram', 'instagram links reels', lib2('instagram')], ['library videos', 'videos youtube saved videos', lib2('videos')],
    ['atlas', 'atlas knowledge notes tree', () => { H().setTab('atlas'); return 'opened Atlas'; }],
    ['course', 'course curriculum learning order roadmap hashtags knowledge graph course', async () => { H().setTab('atlas'); await new Promise((r) => setTimeout(r, 300)); window.LGReelsUI && window.LGReelsUI.openCourse({}); return 'opened the course'; }],
    ['reels', 'reels instagram clips reels and clips saved reels', () => legacy({ type: 'open', screen: 'library', sub: 'instagram' })],
    ['atlas full screen', 'atlas full screen map fullscreen tiles tile mode cards connections', async () => { H().setTab('atlas'); await new Promise((r) => setTimeout(r, 300)); AT().openFull({ embed: false }); return 'opened the Atlas tiles in full screen'; }],
    ['atlas tiles', 'tiles tile view', atlasThen(clickSel('#knSeg [data-v="tiles"]', 'showing tiles'))],
    ['atlas 2d graph', 'atlas graph 2d', atlasThen(clickSel('#knSeg [data-v="2d"]', 'showing the 2D graph'))],
    ['atlas 3d', 'atlas 3d rotate galaxy', atlasThen(clickSel('#knSeg [data-v="3d"]', 'showing the 3D view'))],
    ['atlas cards', 'atlas cards grid', atlasThen(clickSel('#knSeg [data-v="cards"]', 'showing cards'))],
    ['atlas insights', 'insights orphans hubs stats', atlasThen(clickSel('#knIn'))], ['atlas review', 'atlas review due spaced', atlasThen(clickSel('#knRv'))],
    ['atlas categories', 'categories manage colours colors taxonomy', atlasThen(clickSel('#knCatM'))], ['atlas capture', 'capture quick add inbox', atlasThen(clickSel('#knCap'))],
    ['atlas menu', 'atlas export backup notion menu', atlasThen(clickSel('#knMenu'))],
    ['settings', 'settings profile preferences', clickSel('#settingsBtn')],
    ['app panel', 'app panel overview', () => { window.LG.openPanel('home'); return 'opened'; }], ['ai settings', 'ai brain provider key model groq', () => { window.LG.openPanel('ai'); return 'opened AI brain settings'; }],
    ['cloud sync', 'cloud sync sign in supabase account', () => { window.LG.openPanel('sync'); return 'opened Cloud sync'; }], ['request a feature', 'build feature request builder github', () => { window.LG.openPanel('build'); return 'opened'; }],
    ['data', 'data backup export import', () => { window.LG.openPanel('data'); return 'opened'; }],
    ['command bar', 'command bar search palette ctrl k', () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true })); return 'opened'; }],
    ['neural lab', 'lab neural network playground', () => legacy({ type: 'lab' })], ['attention visualiser', 'attention visualizer', () => legacy({ type: 'attention' })],
    ['flashcard review', 'flashcards review cards spaced repetition', () => legacy({ type: 'review' })], ['plan my week', 'plan week schedule', () => { const b = [...document.querySelectorAll('#jChips .chip')].find((x) => /Plan my week/.test(x.textContent)); if (b) { b.click(); return 'planning the week'; } return { ok: false, error: 'Not available right now.' }; }],
  ];
  const placeNames = PLACES.map((p) => p[0]);
  async function openPlace(target) { const q = AC.norm(target);
    const exact = PLACES.find((p) => p[0] === q) || PLACES.find((p) => (' ' + p[1] + ' ').includes(' ' + q + ' ') && q.length > 2);
    const near = exact ? null : AC.closest(q, placeNames, 1)[0]; const hit = exact || (near && AC.lev(q, near) <= Math.max(2, q.length / 4) ? PLACES.find((p) => p[0] === near) : null);
    if (hit) { const r = await hit[2](); return r && r.ok === false ? r : { opened: hit[0], detail: r }; } return null; }

  /* ---------- reading and using the screen like a person would ---------- */
  let CTRL = [];
  const visEl = (e) => { if (!e.isConnected) return false; const r = e.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return false; const st = getComputedStyle(e); return st.visibility !== 'hidden' && st.display !== 'none' && !e.closest('[hidden]') && +st.opacity !== 0; };
  function layer() { const top = window.LGClose && window.LGClose.top(); const sel = { confirm: '#mcard', modal: '#mcard', panel: '.lg-panel', cmd: '#cmd', fullAtlas: '#knFull', atlasSearch: '#knSo', battle: '#battle', lab: '#lab', attention: '#att', jarvis: null }[top];
    return { name: top || 'main', root: (sel && document.querySelector(sel)) || null }; }
  const labelOf = (e) => clip(String(e.getAttribute('aria-label') || e.title || (e.tagName === 'INPUT' || e.tagName === 'TEXTAREA' ? (e.placeholder || (e.labels && e.labels[0] && e.labels[0].textContent) || e.name) : e.innerText || e.textContent) || e.id || '').replace(/\s+/g, ' ').trim(), 70);
  function scan(filter, limit) { const L = layer(); const roots = L.root ? [L.root] : [document.querySelector('.view:not([hidden])'), document.querySelector('#tabs'), document.querySelector('.top, header'), document.querySelector('#knHost')].filter(Boolean);
    const seen = new Set(), out = []; for (const r of roots) for (const e of r.querySelectorAll('button, a[href], input:not([type=hidden]), textarea, select, [role=button], [data-id].kn-tn, .kn-card, .kn-fc, .cmd-it')) { if (seen.has(e) || !visEl(e) || e.closest('#jarvis')) continue; seen.add(e); const lb = labelOf(e); if (!lb) continue; out.push({ e, label: lb, kind: e.tagName === 'INPUT' || e.tagName === 'TEXTAREA' ? 'field' : e.tagName === 'SELECT' ? 'select' : 'button' }); }
    const f = filter ? AC.norm(filter) : ''; const list = f ? out.filter((c) => AC.norm(c.label).includes(f) || f.split(' ').every((w) => AC.norm(c.label).includes(w))) : out;
    CTRL = list.slice(0, limit); return { layer: L.name, total: list.length, controls: CTRL.map((c, i) => ({ i, kind: c.kind, label: c.label, ...(c.kind === 'select' ? { options: [...c.e.options].slice(0, 12).map((o) => o.text) } : {}), ...(c.kind === 'field' ? { value: clip(c.e.value, 60) } : {}) })) }; }
  function pick(target, kinds) { if (/^\d+$/.test(String(target)) && CTRL[+target]) return CTRL[+target];
    scan('', 400); const pool = CTRL.filter((c) => !kinds || kinds.includes(c.kind)); const r = AC.resolveRef(pool.map((c, i) => ({ id: String(i), title: c.label, c })), target, { what: 'control' });
    if (r.error) return { error: r.error, candidates: (r.candidates || []).map((x) => x.title) }; return r.item.c; }
  const DANGER = /\b(delete|remove|clear|reset|erase|discard|sign ?out|log ?out|wipe|forget|unlink|archive)\b/i;

  const DEFS = [
    /* ---------- read ---------- */
    { name: 'overview', group: 'read', doc: 'Small picture of everything: today’s plan, open tasks, courses, topic counts, reviews due, Atlas size. Call first for “what should I do / how am I doing”.', args: {}, run: () => {
      const h = H(), t = h.today(), tp = [...h.C('topics').values()].filter((x) => !x.hidden), by = {}; tp.forEach((x) => { by[x.status || 'todo'] = (by[x.status || 'todo'] || 0) + 1; });
      const at = items(), K = KC();
      return { date: t, learner: h.profile().name || '', today_plan: h.dayItems(t).map((x, i) => ({ index: i, title: clip(x.title, 70), minutes: x.minutes, done: !!x.done })), open_tasks: [...h.C('tasks').values()].filter((x) => !x.done).slice(0, 8).map((x) => lite('task', x)),
        courses: h.activeCourses().slice(0, 5).map((c) => ({ id: c.id, title: clip(c.title || c.ask, 60), progress: Math.round(h.courseProg(c).pct * 100) + '%' })), topics: by, flashcards_due: h.learnedDue().length, streak_days: h.streak(), atlas: { items: at.length, due_for_review: K ? at.filter((i) => K.isDue(i)).length : 0 }, hermes_online: !!h.hermesOnline() };
    } },
    { name: 'search', group: 'read', doc: 'Find anything by MEANING (plain English is fine) across Atlas, topics, courses, tasks, paths. Returns ids for other tools.', args: { query: 'str*', kinds: { t: 'list', doc: 'subset of atlas,topic,course,task,path' }, limit: { t: 'int', min: 1, max: 20, def: 8 } }, example: { tool: 'search', args: { query: 'how models focus on important words' } }, run: async (a) => (await findAnything(a.query, a.kinds, a.limit)).results },
    { name: 'list', group: 'read', doc: 'List items of one kind (bounded). Use offset to page.', args: { kind: KINDS + '*', status: 'str', limit: { t: 'int', min: 1, max: 30, def: 12 }, offset: { t: 'int', min: 0, def: 0 } }, example: { tool: 'list', args: { kind: 'topic', status: 'learning' } }, run: (a) => {
      let l = lib(a.kind).filter((x) => !x.hidden); if (a.status) l = l.filter((x) => String(x.status || (a.kind === 'task' ? (x.done ? 'done' : 'open') : '')).toLowerCase() === a.status.toLowerCase()); return { total: l.length, items: l.slice(a.offset, a.offset + a.limit).map((x) => lite(a.kind, x)) };
    } },
    { name: 'get', group: 'read', doc: 'Full detail of one topic/course/task/path/problem by id or exact title.', args: { kind: KINDS + '*', id: 'str*' }, example: { tool: 'get', args: { kind: 'topic', id: 'transformers-ab12' } }, run: wrapRef((a) => {
      const r = AC.resolveRef(lib(a.kind), a.id, { keys: ['title', 'ask', 'name'], what: a.kind }); if (r.error) return { ok: false, error: r.error, candidates: r.candidates };
      const x = JSON.parse(JSON.stringify(r.item)); for (const k of Object.keys(x)) { if (typeof x[k] === 'string') x[k] = clip(x[k], 700); else if (Array.isArray(x[k])) x[k] = x[k].slice(0, 12).map((e) => (e && typeof e === 'object' ? clip(JSON.stringify(e), 240) : e)); } return x;
    }) },

    /* ---------- Atlas (the knowledge system) ---------- */
    { name: 'atlas_search', group: 'atlas', doc: 'Search Atlas items by meaning or words. Returns ids.', args: { query: 'str*', category: { t: 'str', doc: 'optional category/subcategory name to restrict to' }, limit: { t: 'int', min: 1, max: 20, def: 8 } }, example: { tool: 'atlas_search', args: { query: 'RAG' } }, run: async (a) => { atlasReady(); let r = (await findAnything(a.query, ['atlas'], 40)).results; if (a.category) { const q = AC.norm(a.category); r = r.filter((x) => { const c = KC().classify(window.LGAtlas.map, items().find((i) => i.id === x.id), window.LGAtlas.tax); return AC.norm(c.catName).includes(q) || AC.norm(c.subName).includes(q); }); } return r.slice(0, a.limit); } },
    { name: 'atlas_tree', group: 'atlas', doc: 'Show the hierarchy (ids + titles) below an item, or the top level if id is omitted.', args: { id: 'str', depth: { t: 'int', min: 1, max: 3, def: 2 } }, run: wrapRef((a) => { atlasReady(); const K = KC(); const walk = (id, d) => K.childrenOf(items(), id).slice(0, 25).map((k) => ({ id: k.id, title: clip(k.title, 60), type: k.type, ...(d > 1 ? { children: walk(k.id, d - 1) } : {}) })); const root = a.id ? atlasRef(a.id).id : null; return walk(root, a.depth); }) },
    { name: 'atlas_get', group: 'atlas', doc: 'One Atlas item with notes, links, labelled relations (outgoing + incoming), parent path and children.', args: { id: 'str*' }, run: wrapRef((a) => { atlasReady(); const K = KC(), x = atlasRef(a.id); const nm = (id) => { const o = items().find((i) => i.id === id); return o ? clip(o.title, 60) : id; };
      return { ...brief(x), path: K.pathOf(items(), x.id).map((p) => p.title).join(' / '), notes: clip(x.notes, 1500), tags: x.meta.tags, domain: x.meta.domain || '', links: x.links.slice(0, 15), relates_to: x.rels.map((r) => ({ label: r.label, id: r.to, title: nm(r.to) })), related_from: K.incoming(items(), x.id).map((r) => ({ label: r.label, id: r.from, title: nm(r.from) })), children: K.childrenOf(items(), x.id).slice(0, 25).map(brief) }; }) },
    { name: 'atlas_create', group: 'atlas', write: true, doc: 'Create an Atlas item (one place in the tree). parent = id or title of an existing item (omit for top level).', args: { title: { t: 'str', req: true, max: 300 }, type: 'area|topic|concept|resource|project|note', parent: 'str', notes: { t: 'str', max: 8000 }, tags: 'list', status: 'idea|active|paused|done', url: { t: 'str', doc: 'optional resource link' } }, example: { tool: 'atlas_create', args: { title: 'RAG', type: 'topic', parent: 'AI Curriculum', notes: 'Retrieval-augmented generation' } }, run: wrapRef((a) => {
      const api = atlasReady(), f = { title: a.title, type: a.type || 'topic', notes: a.notes || '', meta: { tags: a.tags || [], status: a.status || 'idea' } };
      if (a.parent) f.parent = atlasRef(a.parent).id; if (a.url) { if (!KC().isUrl(a.url)) return { ok: false, error: 'url must start with http:// or https://' }; f.links = [{ label: '', url: a.url }]; }
      const it = api.create(f); return { id: it.id, title: it.title, parent: it.parent || null };
    }) },
    { name: 'atlas_edit', group: 'atlas', write: true, doc: 'Change fields of an Atlas item. Only pass what changes. (Move it with atlas_move.) Notes are REPLACED unless append_notes is used.', args: { id: 'str*', title: 'str', type: 'area|topic|concept|resource|project|note', notes: { t: 'str', max: 8000 }, append_notes: { t: 'str', max: 4000, doc: 'text added after existing notes' }, status: 'idea|active|paused|done', progress: { t: 'int', min: 0, max: 100 }, tags: 'list', pinned: 'bool', domain: { t: 'str', doc: 'category or subcategory id/name to place it in' }, color: { t: 'str', doc: '#RRGGBB or empty' } }, example: { tool: 'atlas_edit', args: { id: 'k-abc', status: 'active', progress: 40 } }, run: wrapRef((a) => {
      const api = atlasReady(), x = atlasRef(a.id), p = {}, meta = { ...x.meta }; let metaChanged = false;
      if (a.title) p.title = a.title; if (a.type) p.type = a.type; if (a.notes != null) p.notes = a.notes; if (a.append_notes) p.notes = (a.notes != null ? a.notes : x.notes) + (x.notes ? '\n\n' : '') + a.append_notes;
      if (a.domain !== undefined && a.domain !== '') { const T = window.LGAtlas.tax; if (!T.node.has(a.domain)) { const r = AC.resolveRef([...T.node.values()].map((n) => ({ id: n.id, title: n.general ? n.name : n.name + ' ' + n.catName })), a.domain, { what: 'category' }); if (r.error) return { ok: false, error: r.error, candidates: r.candidates }; a.domain = r.item.id; } }
      for (const k of ['status', 'progress', 'tags', 'pinned', 'domain']) if (a[k] !== undefined) { meta[k] = a[k]; metaChanged = true; }
      if (a.color !== undefined) { if (a.color && !KC().HEX.test(a.color)) return { ok: false, error: 'color must look like #FF5C73' }; meta.color = a.color; metaChanged = true; }
      if (metaChanged) p.meta = meta; if (!Object.keys(p).length) return { ok: false, error: 'Nothing to change.', hint: 'Pass at least one field besides id.' };
      api.edit(x.id, p); return { id: x.id, changed: Object.keys(p).join(',') };
    }) },
    { name: 'atlas_move', group: 'atlas', write: true, doc: 'Move an item under another parent (or to top level with parent="").', args: { id: 'str*', parent: { t: 'str', doc: 'id/title of the new parent, empty = top level' } }, example: { tool: 'atlas_move', args: { id: 'k-abc', parent: 'k-def' } }, run: wrapRef((a) => {
      const api = atlasReady(), x = atlasRef(a.id), np = a.parent ? atlasRef(a.parent).id : null; try { api.editMany(KC().moveItem(items(), x.id, np), 'move'); } catch (e) { return { ok: false, error: e.message }; } return { id: x.id, parent: np }; }) },
    { name: 'atlas_link', group: 'atlas', write: true, doc: 'Add a labelled cross-link from → to (e.g. “depends on”, “see also”, “contrasts with”). mutual=true adds both directions.', args: { from: 'str*', to: 'str*', label: { t: 'str', req: true, max: 80 }, mutual: 'bool' }, example: { tool: 'atlas_link', args: { from: 'k-1', to: 'k-2', label: 'depends on' } }, run: wrapRef((a) => {
      const api = atlasReady(), f = atlasRef(a.from), t = atlasRef(a.to); let p; try { p = KC().addRelation(items(), f.id, t.id, a.label, { mutual: !!a.mutual }); } catch (e) { return { ok: false, error: e.message }; } if (!p.length) return { ok: true, result: 'already linked' }; api.editMany(p, 'link'); return { from: f.id, to: t.id, label: a.label }; }) },
    { name: 'atlas_unlink', group: 'atlas', write: true, doc: 'Remove cross-link(s) from → to (all labels unless label is given).', args: { from: 'str*', to: 'str*', label: 'str' }, run: wrapRef((a) => { const api = atlasReady(), f = atlasRef(a.from), t = atlasRef(a.to); const p = KC().removeRelation(items(), f.id, t.id, a.label); if (!p.length) return { ok: false, error: 'No such link.' }; api.editMany(p, 'unlink'); return 'removed'; }) },
    { name: 'atlas_add_resource', group: 'atlas', write: true, doc: 'Attach a link/resource (YouTube, article, paper, Instagram…) to an item. Existing links are kept.', args: { id: 'str*', url: 'str*', label: { t: 'str', max: 200 } }, example: { tool: 'atlas_add_resource', args: { id: 'k-1', url: 'https://www.youtube.com/watch?v=aircAruvnKk', label: 'Neural networks, 3Blue1Brown' } }, run: wrapRef((a) => {
      const api = atlasReady(), x = atlasRef(a.id); if (!KC().isUrl(a.url)) return { ok: false, error: 'url must start with http:// or https://' }; if (x.links.some((l) => l.url === a.url)) return 'already attached'; api.edit(x.id, { links: [...x.links, { label: a.label || '', url: a.url }] }); return { id: x.id, links: x.links.length + 1 }; }) },
    { name: 'atlas_delete', group: 'atlas', write: true, danger: true, doc: 'Delete an item (its children move up; links to it are removed). The user is asked first; Undo is available.', args: { id: 'str*' }, run: wrapRef((a) => { const api = atlasReady(), x = atlasRef(a.id); api.remove(x.id); return { deleted: x.title }; }) },
    { name: 'atlas_undo', group: 'atlas', write: true, doc: 'Undo the last Atlas change.', args: {}, run: () => { atlasReady().undo(); return 'undone'; } },
    { name: 'atlas_suggest', group: 'atlas', doc: 'Possible cross-links for an item (mentions in notes, shared tags).', args: { id: 'str*' }, run: wrapRef((a) => { atlasReady(); const x = atlasRef(a.id); return KC().suggestLinks(items(), x.id).map((g) => ({ id: g.id, title: (items().find((i) => i.id === g.id) || {}).title, why: g.why })); }) },
    { name: 'atlas_insights', group: 'atlas', doc: 'Health of the Atlas: orphans, hubs, items due for review, inbox size.', args: {}, run: () => { atlasReady(); const r = KC().insights(items()); return { ...r, orphans: r.orphans.slice(0, 10), due: r.due.slice(0, 10) }; } },
    { name: 'atlas_from_brain', group: 'atlas', write: true, doc: 'Create Atlas items pointing at the existing Brain topics (never edits topics). Idempotent.', args: {}, run: () => { const h = H(); const t = {}, c = {}; for (const [id, x] of h.C('topics')) t[id] = x; for (const [id, x] of h.C('categories')) c[id] = x; const plan = KC().fromTopics(t, c, items()); const api = atlasReady(); plan.forEach((it) => api.create(it, { silent: true })); return { created: plan.length }; } },
    { name: 'atlas_open', group: 'atlas', doc: 'Show an Atlas item on screen for the user.', args: { id: 'str*' }, run: wrapRef((a) => { const x = atlasRef(a.id); H().setTab('atlas'); setTimeout(() => AT().select(x.id, true), 250); return 'opened'; }) },
    { name: 'atlas_research', group: 'atlas', write: true, doc: 'Ask Claude Code (GitHub Actions) to find real resources (YouTube, articles, papers) for Atlas items and attach them. scope = an item id or "all".', args: { scope: 'str' }, run: async (a) => { const gh = window.LG && window.LG.GH; if (!gh) return { ok: false, error: 'GitHub builder is not available here.' }; let scope = 'all'; if (a.scope && a.scope !== 'all') scope = atlasRef(a.scope).id; const ok = await gh.runWorkflow('atlas-research.yml', { scope }); return ok ? 'Research started; results appear in Atlas within a few minutes.' : { ok: false, error: 'No GitHub token: the Actions page was opened for the user to press Run.' }; } },

    /* ---------- Brain topics ---------- */
    { name: 'topic_add', group: 'brain', write: true, doc: 'Add a Brain topic to learn.', args: { title: { t: 'str', req: true, max: 120 }, category: { t: 'str', doc: 'exact category name' }, status: 'todo|learning|learned', priority: { t: 'int', min: 1, max: 3 }, why: { t: 'str', max: 300 } }, example: { tool: 'topic_add', args: { title: 'Quantization', category: 'LLMs', status: 'todo' } }, run: (a) => legacy({ type: 'add_topic', ...a }) },
    { name: 'topic_set', group: 'brain', write: true, doc: 'Change a topic’s status or priority.', args: { title: 'str*', status: 'todo|learning|learned', priority: { t: 'int', min: 1, max: 3 } }, run: (a) => legacy({ type: 'set_topic', ...a }) },
    { name: 'topic_move', group: 'brain', write: true, doc: 'Move a topic on the Kanban.', args: { title: 'str*', lane: 'backlog|horizontal|vertical|review|mastered' }, run: (a) => legacy({ type: 'move_topic', ...a }) },
    { name: 'topic_add_cards', group: 'brain', write: true, doc: 'Add flashcards to a topic.', args: { title: 'str*', cards: { t: 'list', req: true, doc: 'list of {"q":"..","a":".."}', max: 12 } }, example: { tool: 'topic_add_cards', args: { title: 'Transformers', cards: [{ q: 'What is attention?', a: 'Weighted mix of values by query-key similarity' }] } }, run: (a) => legacy({ type: 'add_cards', title: a.title, cards: a.cards }) },
    { name: 'topic_hide', group: 'brain', write: true, doc: 'Hide a topic (reversible in the app).', args: { title: 'str*' }, run: (a) => legacy({ type: 'hide_topic', ...a }) },
    { name: 'topic_research', group: 'brain', write: true, doc: 'Quick in-app web research that fills the topic’s explanation, sources and cards.', args: { title: 'str*' }, run: (a) => legacy({ type: 'research_topic', ...a }) },

    /* ---------- plan, tasks ---------- */
    { name: 'plan_add', group: 'plan', write: true, doc: 'Add a step to a day of the study plan.', args: { date: 'date', title: { t: 'str', req: true, max: 140 }, minutes: { t: 'int', min: 5, max: 240, def: 20 }, url: 'str' }, example: { tool: 'plan_add', args: { date: 'today', title: 'Read the attention paper', minutes: 30 } }, run: (a) => legacy({ type: 'add_item', ...a }) },
    { name: 'plan_done', group: 'plan', write: true, doc: 'Mark a plan item done (index from overview/today_plan).', args: { date: 'date', index: { t: 'int', req: true, min: 0 } }, run: (a) => legacy({ type: 'mark_done', ...a }) },
    { name: 'plan_remove', group: 'plan', write: true, doc: 'Remove a plan item by index.', args: { date: 'date', index: { t: 'int', req: true, min: 0 } }, run: (a) => legacy({ type: 'remove_item', ...a }) },
    { name: 'task_add', group: 'plan', write: true, doc: 'Add a to-do.', args: { title: { t: 'str', req: true, max: 140 }, due: 'date' }, example: { tool: 'task_add', args: { title: 'Finish RAG notes', due: 'tomorrow' } }, run: (a) => legacy({ type: 'add_task', title: a.title, due: a.due || '' }) },
    { name: 'task_done', group: 'plan', write: true, doc: 'Complete a to-do by title.', args: { title: 'str*' }, run: (a) => legacy({ type: 'complete_task', ...a }) },

    /* ---------- courses ---------- */
    { name: 'course_create', group: 'courses', write: true, doc: 'Ask for a new YouTube-based course (Claude writes it in the cloud job).', args: { request: { t: 'str', req: true, max: 400 }, level: 'beginner|intermediate|advanced', minutes_per_day: { t: 'int', min: 10, max: 240, def: 45 } }, run: (a) => legacy({ type: 'create_course', ...a }) },
    { name: 'course_schedule', group: 'courses', write: true, doc: 'Spread a course’s videos over the coming days.', args: { course_id: 'str*' }, run: (a) => legacy({ type: 'schedule_course', ...a }) },
    { name: 'video_done', group: 'courses', write: true, doc: 'Mark a course video watched/unwatched.', args: { course_id: 'str*', video_key: 'str*', done: { t: 'bool', def: true } }, run: (a) => legacy({ type: 'mark_video', ...a }) },

    /* ---------- do / control ---------- */
    { name: 'open', group: 'control', doc: 'Open ANYTHING: a screen (today, brain, radar, courses, library tasks, atlas full screen, atlas categories, settings, ai settings, cloud sync, neural lab…) or any item by name/meaning (topic, course, Atlas item, path, task).', args: { target: 'str*', kind: { t: 'str', doc: 'optional: atlas|topic|course|task|path to open an item of that kind' } }, example: { tool: 'open', args: { target: 'atlas full screen' } }, run: async (a) => {
      if (!a.kind) { const p = await openPlace(a.target); if (p) return p; }
      const f = await findAnything(a.target, a.kind ? [a.kind] : null, 5); const top = f.results[0]; if (!top) return { ok: false, error: `Nothing called “${clip(a.target, 50)}”.`, hint: 'Places you can open: ' + placeNames.join(', ') };
      const h = H(); if (top.kind === 'atlas') { h.setTab('atlas'); setTimeout(() => AT() && AT().select(top.id, true), 300); }
      else if (top.kind === 'topic') await legacy({ type: 'open_topic', title: top.title }); else if (top.kind === 'course') await legacy({ type: 'open_course', course_id: top.id });
      else if (top.kind === 'task') await legacy({ type: 'open', screen: 'library', sub: 'tasks' }); else if (top.kind === 'path') await legacy({ type: 'open', screen: 'library', sub: 'paths' });
      return { opened: top.kind + ': ' + top.title, id: top.id, others: f.results.slice(1, 4).map((x) => x.kind + ': ' + x.title) }; } },
    { name: 'atlas_tiles', group: 'atlas', doc: 'Open the Atlas TILES map (dotted canvas, a small card per item, all connections drawn). about = show only everything about a subject (by meaning) plus its connections; category = one category/subcategory; fullscreen=false keeps it inside the Atlas.', args: { about: 'str', category: 'str', fullscreen: { t: 'bool', def: true } }, example: { tool: 'atlas_tiles', args: { about: 'fine tuning', fullscreen: true } }, run: async (a) => {
      const api = atlasReady(); H().setTab('atlas'); await new Promise((r) => setTimeout(r, 300)); let cat;
      if (a.category) { const T = window.LGAtlas.tax; const r = AC.resolveRef([...T.node.values()].map((n) => ({ id: n.id, title: n.general ? n.name : n.catName + ' ' + n.name, n })), a.category, { what: 'category' }); if (r.error) return { ok: false, error: r.error, hint: 'Categories: ' + T.cats.map((c) => c.name).join(', ') }; cat = { cat: r.item.n.cat, sub: r.item.n.general ? '' : r.item.n.id }; }
      if (!a.fullscreen) api.setView('tiles'); api.openFull({ embed: !a.fullscreen, category: cat, about: a.about === undefined ? '' : a.about }); await new Promise((r) => setTimeout(r, 200));
      const ids = a.about ? await api.tilesAbout(a.about) : []; const shown = document.querySelectorAll('#knFull .kn-fc').length;
      return { opened: a.fullscreen ? 'tiles full screen' : 'tiles view', about: a.about || null, category: a.category || null, cards_shown: shown, main_matches: ids.slice(0, 12).map((id) => (items().find((x) => x.id === id) || {}).title).filter(Boolean) }; } },
    { name: 'atlas_course', group: 'atlas', doc: 'The COURSE built from the knowledge graph: every Atlas item in learning order (prerequisites first), each with hashtags for level (#basics #intermediate #advanced), topic (#llm #agents #ai…) and where it came from (#instagram #brain #course). tags = comma-separated hashtags to filter by (any within a kind, all across kinds). Opens the course screen unless open=false and returns the first lessons.', args: { tags: 'str', open: { t: 'bool', def: true } }, example: { tool: 'atlas_course', args: { tags: 'llm, basics' } }, run: async (a) => {
      const U = window.LGReelsUI; if (!U) return { ok: false, error: 'The course screen is still loading.', hint: 'Try again in a second.' }; const tags = String(a.tags || '').split(/[\s,]+/).filter(Boolean);
      if (a.open !== false) { H().setTab('atlas'); await new Promise((r) => setTimeout(r, 300)); U.openCourse({ tags }); } const c = U.course(tags);
      return { opened: a.open !== false, filter: tags, lessons_total: c.lessons.length, in_graph: c.total, first_lessons: c.lessons.slice(0, 15).map((l) => l.step + '. ' + l.title + ' [' + l.level + '] ' + l.tags.filter((t) => t !== l.level).slice(0, 4).map((t) => '#' + t).join(' ')), hashtags: c.tags.slice(0, 24).map((t) => '#' + t.tag + ' (' + t.count + ')') }; } },
    { name: 'reel_save', group: 'atlas', write: true, doc: 'Save an Instagram Reel (or post) link into Reels & Clips, optionally with its caption/transcript, and open the research screen where the user can edit the instructions, research it now or with Claude, and add it to the knowledge base.', args: { url: 'str*', title: 'str', caption: 'str', research: { t: 'bool', def: true } }, run: async (a) => {
      const U = window.LGReelsUI, R = window.LGReels; if (!U) return { ok: false, error: 'Reels tools are still loading.', hint: 'Try again in a second.' }; const s = R.shareToReel({ url: a.url, title: a.title, text: a.caption }); if (!s) return { ok: false, error: 'That is not an Instagram Reel/post link.', hint: 'Use a link like https://www.instagram.com/reel/XXXX/' };
      if (a.title) s.title = a.title; if (a.caption) s.caption = a.caption; const r = await U.saveReel(s); if (a.research !== false) { await legacy({ type: 'open', screen: 'library', sub: 'instagram' }); setTimeout(() => U.openResearch(r.id), 400); }
      return { saved: !r.existing, already_saved: r.existing, id: r.id, next: 'The user reviews/edits the instructions on screen and presses Research; the result then has an “Add to knowledge base” button.' }; } },
    { name: 'ui_read', group: 'screen', doc: 'What is on screen now: which screen/pop-up is open, its heading and visible text (short). Use before ui_controls when unsure.', args: {}, run: () => { const L = layer(); const root = L.root || document.querySelector('.view:not([hidden])') || document.body; const h = root.querySelector('h1,h2,h3'); return { screen: (document.querySelector('#tabs button.on') || {}).textContent || '', layer: L.name, heading: h ? clip(h.textContent.trim(), 80) : '', text: clip((root.innerText || '').replace(/\n{2,}/g, '\n'), 1400) }; } },
    { name: 'ui_controls', group: 'screen', doc: 'List the buttons, fields and menus visible right now (top-most pop-up first), with an index i for ui_click / ui_fill. filter narrows by words.', args: { filter: 'str', limit: { t: 'int', min: 5, max: 60, def: 40 } }, run: (a) => scan(a.filter, a.limit) },
    { name: 'ui_click', group: 'screen', write: true, doc: 'Click a visible control by its index (from ui_controls) or its label. Buttons that delete/clear/reset ask the user first.', args: { target: 'str*' }, example: { tool: 'ui_click', args: { target: 'Full screen' } }, run: async (a, ctx) => {
      const c = pick(a.target); if (c.error) return { ok: false, error: c.error, hint: c.candidates && c.candidates.length ? 'Maybe: ' + c.candidates.join(' | ') : 'Call ui_controls to see what is on screen.' };
      if (DANGER.test(c.label)) { const ok = ctx && ctx.confirm ? await ctx.confirm('click “' + c.label + '”') : false; if (!ok) return { ok: false, error: 'The user did not approve this action.', hint: 'Do not retry; ask the user.' }; }
      c.e.scrollIntoView({ block: 'center', behavior: 'instant' }); if (c.e.tagName === 'SELECT') { c.e.focus(); return { clicked: c.label, note: 'This is a menu: use ui_fill with the option text.' }; }
      c.e.click(); await new Promise((r) => setTimeout(r, 300)); const L = layer(); return { clicked: c.label, now: L.name }; } },
    { name: 'ui_fill', group: 'screen', write: true, doc: 'Type into a visible field, or choose an option in a menu, by index or label. submit=true presses Enter.', args: { target: 'str*', text: { t: 'str', req: true, max: 4000 }, submit: 'bool' }, example: { tool: 'ui_fill', args: { target: 'Search notes', text: 'attention', submit: false } }, run: async (a) => {
      const c = pick(a.target, ['field', 'select']); if (c.error) return { ok: false, error: c.error, hint: 'Call ui_controls to see the fields.' }; const e = c.e;
      if (e.tagName === 'SELECT') { const o = [...e.options].find((x) => AC.norm(x.text) === AC.norm(a.text) || x.value === a.text) || [...e.options].find((x) => AC.norm(x.text).includes(AC.norm(a.text))); if (!o) return { ok: false, error: 'No such option.', hint: 'Options: ' + [...e.options].slice(0, 15).map((x) => x.text).join(' | ') }; e.value = o.value; e.dispatchEvent(new Event('change', { bubbles: true })); return { chose: o.text }; }
      e.focus(); const proto = e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(e, a.text); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true }));
      if (a.submit) { e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); if (e.form) e.form.requestSubmit ? e.form.requestSubmit() : e.form.submit(); }
      await new Promise((r) => setTimeout(r, 250)); return { filled: c.label, submitted: !!a.submit }; } },
    { name: 'ui_close', group: 'screen', doc: 'Close the top-most pop-up/overlay (like pressing ✕ or Back).', args: {}, run: () => { const id = window.LGClose && window.LGClose.closeTop(); return id ? { closed: id } : 'nothing was open'; } },
    { name: 'atlas_filter', group: 'atlas', doc: 'Show only one category (e.g. "AI", "System design") or subcategory ("LLMs") in the Atlas; empty = all.', args: { category: 'str' }, run: (a) => { const api = atlasReady(); const T = window.LGAtlas.tax; if (!a.category) { api.setFilter('', ''); return 'showing all categories'; } const q = AC.norm(a.category); let hit = null; for (const n of T.node.values()) if (AC.norm(n.name) === q || AC.norm(n.catName + ' ' + n.name) === q) { hit = n; break; } if (!hit) { const all = [...T.node.values()]; const r = AC.resolveRef(all.map((n) => ({ id: n.id, title: n.general ? n.name : n.catName + ' › ' + n.name })), a.category, { what: 'category' }); if (r.error) return { ok: false, error: r.error, hint: 'Categories: ' + T.cats.map((c) => c.name + ' (' + c.subs.map((x) => x.name).join(', ') + ')').join('; ') }; hit = T.node.get(r.item.id); } H().setTab('atlas'); api.setFilter(hit.cat, hit.general ? '' : hit.id); return { showing: hit.general ? hit.catName : hit.catName + ' › ' + hit.name }; } },
    { name: 'focus_start', group: 'control', write: true, doc: 'Start a focus timer.', args: { title: { t: 'str', def: 'Focus session' }, minutes: { t: 'int', min: 5, max: 120, def: 25 } }, run: (a) => legacy({ type: 'focus', ...a }) },
    { name: 'review_start', group: 'control', write: true, doc: 'Start the flashcard review.', args: {}, run: () => legacy({ type: 'review' }) },
    { name: 'research_web', group: 'control', write: true, doc: 'Queue web research for the cloud job (answer appears in the library).', args: { query: { t: 'str', req: true, max: 300 }, mode: 'learn|compare|reverse' }, run: (a) => legacy({ type: 'research', ...a }) },
    { name: 'remember', group: 'control', write: true, doc: 'Save a durable fact about the learner (goals, preferences, schedule).', args: { fact: { t: 'str', req: true, max: 200 } }, run: (a) => legacy({ type: 'remember', ...a }) },
    { name: 'forget', group: 'control', write: true, doc: 'Forget a remembered fact (matching text).', args: { fact: 'str*' }, run: (a) => legacy({ type: 'forget', ...a }) },
    { name: 'hermes_task', group: 'control', write: true, doc: 'Hand a big, multi-step or file/code task to Hermes on the learner’s PC. Give complete instructions.', args: { task: { t: 'str', req: true, max: 4000 } }, run: (a) => legacy({ type: 'hermes', ...a }) },
    { name: 'build_feature', group: 'control', write: true, doc: 'Ask Claude Code to build a NEW app feature (takes ~10-20 min). Only for changes to the app itself.', args: { title: { t: 'str', req: true, max: 120 }, details: { t: 'str', req: true, max: 2000 } }, run: (a) => legacy({ type: 'build_feature', ...a }) },
    { name: 'app_action', group: 'control', write: true, danger: true, doc: 'Escape hatch: run any older app action by name (set_profile, persona, voice, reply_style, watch, unwatch, run_daily_job, path_step_done, attention, lab, battle, teach_back, open_course, open_topic, plan_moves, set_day). Asks the user first.', args: { type: 'str*', data: { t: 'obj', doc: 'the action’s other fields' } }, run: (a) => legacy({ ...(a.data || {}), type: a.type }) },
  ];

  const APP_MAP = `WHAT THE APP HAS (you can open and operate ALL of it; never say you cannot — use a tool, or ui_controls + ui_click for anything else):
Screens: Today (plan, tasks), Brain (topics graph, Kanban, flashcards), Radar (news), Courses (YouTube courses), Library (topics, paths, research, DSA, news, tasks, buckets, Instagram, videos), Atlas (knowledge notes).
Reels & Clips (Library → Reels & Clips): saved Instagram Reels; per Reel “Research…” = editable instructions → research now (your AI) or queue Claude → editable category/subcategory/hashtags → “Add to knowledge base”. Sharing a Reel from the phone lands there. reel_save {url, caption} saves one.
COURSE (🎓 in the Atlas bar): the whole knowledge graph as one ordered course with hashtag toggles (#basics #llm #agents #instagram #course) — atlas_course {tags}.
Atlas: tree, 2D graph, 3D, Cards, TILES (dotted canvas with small cards + connections; full screen or inside Atlas) — atlas_tiles {about, category} opens “everything about X”; categories → subcategories with colour families (atlas_filter); review, insights, capture, research with Claude (atlas_research), Notion mirror, export.
Also: settings, ⚡ App panel (AI brain = provider/key, Cloud sync, Request a feature, Data), command bar, Neural Lab, attention visualiser, focus timer, quiz battles, Hermes (PC agent).
Search understands meaning: plain English finds the right notes.`;
  let REG = null;
  const registry = () => REG || (REG = AC.makeRegistry(DEFS));
  const describe = (s) => `${s.tool}(${Object.entries(s.args || {}).map(([k, v]) => k + '=' + clip(typeof v === 'string' ? v : JSON.stringify(v), 24)).join(', ')})`;

  /** Jarvis entry point. llm(messages)->Promise<text>. Returns {final, steps, stopped, did:[strings]}. */
  async function ask({ text, history = [], llm, signal, onStep, maxSteps = 12, user, persona, memory = [] }) {
    const h = H(), reg = registry();
    const L = layer(); const extra = APP_MAP + `\nToday is ${h.today()}. On screen: ${(document.querySelector('#tabs button.on') || {}).textContent || '?'}${L.name !== 'main' ? ' with “' + L.name + '” open' : ''}. To do anything the tools do not cover, use ui_read → ui_controls → ui_click/ui_fill.${persona ? ' Voice for the "final" text: ' + persona + '.' : ''}${memory.length ? '\nKnown about the learner: ' + memory.slice(-12).join(' | ') : ''}\nKeep "final" short and specific (exact titles). Do not mention tools or JSON to the user.`;
    const system = AC.systemPrompt(reg, { user, maxSteps, extra });
    const ctx = { confirm: (what) => h.confirm('Jarvis wants to run: ' + what) };
    const out = await AC.run({ llm, reg, goal: text, history, system, maxSteps, ctx, signal, onStep });
    out.did = out.steps.filter((s) => s.ok && s.write).map(describe);
    return out;
  }
  window.LGAgent = { ask, registry, call: (n, a) => AC.call(registry(), n, a, { confirm: (w) => H().confirm('Run: ' + w) }), toolNames: () => registry().names(), DEFS };
})();
