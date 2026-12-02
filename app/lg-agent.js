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

  const DEFS = [
    /* ---------- read ---------- */
    { name: 'overview', group: 'read', doc: 'Small picture of everything: today’s plan, open tasks, courses, topic counts, reviews due, Atlas size. Call first for “what should I do / how am I doing”.', args: {}, run: () => {
      const h = H(), t = h.today(), tp = [...h.C('topics').values()].filter((x) => !x.hidden), by = {}; tp.forEach((x) => { by[x.status || 'todo'] = (by[x.status || 'todo'] || 0) + 1; });
      const at = items(), K = KC();
      return { date: t, learner: h.profile().name || '', today_plan: h.dayItems(t).map((x, i) => ({ index: i, title: clip(x.title, 70), minutes: x.minutes, done: !!x.done })), open_tasks: [...h.C('tasks').values()].filter((x) => !x.done).slice(0, 8).map((x) => lite('task', x)),
        courses: h.activeCourses().slice(0, 5).map((c) => ({ id: c.id, title: clip(c.title || c.ask, 60), progress: Math.round(h.courseProg(c).pct * 100) + '%' })), topics: by, flashcards_due: h.learnedDue().length, streak_days: h.streak(), atlas: { items: at.length, due_for_review: K ? at.filter((i) => K.isDue(i)).length : 0 }, hermes_online: !!h.hermesOnline() };
    } },
    { name: 'search', group: 'read', doc: 'Find anything by words across Atlas, topics, courses, tasks, paths. Returns ids to use in other tools.', args: { query: 'str*', kinds: { t: 'list', doc: 'subset of atlas,topic,course,task,path' }, limit: { t: 'int', min: 1, max: 20, def: 8 } }, example: { tool: 'search', args: { query: 'attention' } }, run: (a) => {
      const q = AC.norm(a.query), want = (a.kinds && a.kinds.length) ? a.kinds : ['atlas', 'topic', 'course', 'task', 'path']; const out = [];
      const hit = (s) => q.split(' ').filter(Boolean).every((w) => AC.norm(s).includes(w));
      if (want.includes('atlas')) for (const x of items()) if (hit(x.title + ' ' + x.notes + ' ' + (x.meta.tags || []).join(' '))) out.push({ kind: 'atlas', ...brief(x) });
      for (const k of ['topic', 'course', 'task', 'path']) if (want.includes(k)) for (const x of lib(k)) if (hit([x.title, x.ask, x.why, x.name].filter(Boolean).join(' '))) out.push({ kind: k, ...lite(k, x) });
      return out.slice(0, a.limit);
    } },
    { name: 'list', group: 'read', doc: 'List items of one kind (bounded). Use offset to page.', args: { kind: KINDS + '*', status: 'str', limit: { t: 'int', min: 1, max: 30, def: 12 }, offset: { t: 'int', min: 0, def: 0 } }, example: { tool: 'list', args: { kind: 'topic', status: 'learning' } }, run: (a) => {
      let l = lib(a.kind).filter((x) => !x.hidden); if (a.status) l = l.filter((x) => String(x.status || (a.kind === 'task' ? (x.done ? 'done' : 'open') : '')).toLowerCase() === a.status.toLowerCase()); return { total: l.length, items: l.slice(a.offset, a.offset + a.limit).map((x) => lite(a.kind, x)) };
    } },
    { name: 'get', group: 'read', doc: 'Full detail of one topic/course/task/path/problem by id or exact title.', args: { kind: KINDS + '*', id: 'str*' }, example: { tool: 'get', args: { kind: 'topic', id: 'transformers-ab12' } }, run: wrapRef((a) => {
      const r = AC.resolveRef(lib(a.kind), a.id, { keys: ['title', 'ask', 'name'], what: a.kind }); if (r.error) return { ok: false, error: r.error, candidates: r.candidates };
      const x = JSON.parse(JSON.stringify(r.item)); for (const k of Object.keys(x)) { if (typeof x[k] === 'string') x[k] = clip(x[k], 700); else if (Array.isArray(x[k])) x[k] = x[k].slice(0, 12).map((e) => (e && typeof e === 'object' ? clip(JSON.stringify(e), 240) : e)); } return x;
    }) },

    /* ---------- Atlas (the knowledge system) ---------- */
    { name: 'atlas_search', group: 'atlas', doc: 'Search Atlas titles+notes. Returns ids.', args: { query: 'str*', limit: { t: 'int', min: 1, max: 20, def: 8 } }, example: { tool: 'atlas_search', args: { query: 'RAG' } }, run: (a) => { atlasReady(); const m = new Map(items().map((i) => [i.id, i])); return KC().search(items(), a.query, { limit: a.limit }).map((r) => ({ ...brief(m.get(r.id)), snippet: clip(r.snippet || '', 120) })); } },
    { name: 'atlas_tree', group: 'atlas', doc: 'Show the hierarchy (ids + titles) below an item, or the top level if id is omitted.', args: { id: 'str', depth: { t: 'int', min: 1, max: 3, def: 2 } }, run: wrapRef((a) => { atlasReady(); const K = KC(); const walk = (id, d) => K.childrenOf(items(), id).slice(0, 25).map((k) => ({ id: k.id, title: clip(k.title, 60), type: k.type, ...(d > 1 ? { children: walk(k.id, d - 1) } : {}) })); const root = a.id ? atlasRef(a.id).id : null; return walk(root, a.depth); }) },
    { name: 'atlas_get', group: 'atlas', doc: 'One Atlas item with notes, links, labelled relations (outgoing + incoming), parent path and children.', args: { id: 'str*' }, run: wrapRef((a) => { atlasReady(); const K = KC(), x = atlasRef(a.id); const nm = (id) => { const o = items().find((i) => i.id === id); return o ? clip(o.title, 60) : id; };
      return { ...brief(x), path: K.pathOf(items(), x.id).map((p) => p.title).join(' / '), notes: clip(x.notes, 1500), tags: x.meta.tags, domain: x.meta.domain || '', links: x.links.slice(0, 15), relates_to: x.rels.map((r) => ({ label: r.label, id: r.to, title: nm(r.to) })), related_from: K.incoming(items(), x.id).map((r) => ({ label: r.label, id: r.from, title: nm(r.from) })), children: K.childrenOf(items(), x.id).slice(0, 25).map(brief) }; }) },
    { name: 'atlas_create', group: 'atlas', write: true, doc: 'Create an Atlas item (one place in the tree). parent = id or title of an existing item (omit for top level).', args: { title: { t: 'str', req: true, max: 300 }, type: 'area|topic|concept|resource|project|note', parent: 'str', notes: { t: 'str', max: 8000 }, tags: 'list', status: 'idea|active|paused|done', url: { t: 'str', doc: 'optional resource link' } }, example: { tool: 'atlas_create', args: { title: 'RAG', type: 'topic', parent: 'AI Curriculum', notes: 'Retrieval-augmented generation' } }, run: wrapRef((a) => {
      const api = atlasReady(), f = { title: a.title, type: a.type || 'topic', notes: a.notes || '', meta: { tags: a.tags || [], status: a.status || 'idea' } };
      if (a.parent) f.parent = atlasRef(a.parent).id; if (a.url) { if (!KC().isUrl(a.url)) return { ok: false, error: 'url must start with http:// or https://' }; f.links = [{ label: '', url: a.url }]; }
      const it = api.create(f); return { id: it.id, title: it.title, parent: it.parent || null };
    }) },
    { name: 'atlas_edit', group: 'atlas', write: true, doc: 'Change fields of an Atlas item. Only pass what changes. (Move it with atlas_move.) Notes are REPLACED unless append_notes is used.', args: { id: 'str*', title: 'str', type: 'area|topic|concept|resource|project|note', notes: { t: 'str', max: 8000 }, append_notes: { t: 'str', max: 4000, doc: 'text added after existing notes' }, status: 'idea|active|paused|done', progress: { t: 'int', min: 0, max: 100 }, tags: 'list', pinned: 'bool', domain: 'str', color: { t: 'str', doc: '#RRGGBB or empty' } }, example: { tool: 'atlas_edit', args: { id: 'k-abc', status: 'active', progress: 40 } }, run: wrapRef((a) => {
      const api = atlasReady(), x = atlasRef(a.id), p = {}, meta = { ...x.meta }; let metaChanged = false;
      if (a.title) p.title = a.title; if (a.type) p.type = a.type; if (a.notes != null) p.notes = a.notes; if (a.append_notes) p.notes = (a.notes != null ? a.notes : x.notes) + (x.notes ? '\n\n' : '') + a.append_notes;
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
    { name: 'open_screen', group: 'control', doc: 'Switch the app to a screen.', args: { screen: 'today|skillmap|courses|library|atlas|settings' }, run: (a) => { if (a.screen === 'atlas') { H().setTab('atlas'); return 'opened'; } return legacy({ type: 'open', screen: a.screen }); } },
    { name: 'focus_start', group: 'control', write: true, doc: 'Start a focus timer.', args: { title: { t: 'str', def: 'Focus session' }, minutes: { t: 'int', min: 5, max: 120, def: 25 } }, run: (a) => legacy({ type: 'focus', ...a }) },
    { name: 'review_start', group: 'control', write: true, doc: 'Start the flashcard review.', args: {}, run: () => legacy({ type: 'review' }) },
    { name: 'research_web', group: 'control', write: true, doc: 'Queue web research for the cloud job (answer appears in the library).', args: { query: { t: 'str', req: true, max: 300 }, mode: 'learn|compare|reverse' }, run: (a) => legacy({ type: 'research', ...a }) },
    { name: 'remember', group: 'control', write: true, doc: 'Save a durable fact about the learner (goals, preferences, schedule).', args: { fact: { t: 'str', req: true, max: 200 } }, run: (a) => legacy({ type: 'remember', ...a }) },
    { name: 'forget', group: 'control', write: true, doc: 'Forget a remembered fact (matching text).', args: { fact: 'str*' }, run: (a) => legacy({ type: 'forget', ...a }) },
    { name: 'hermes_task', group: 'control', write: true, doc: 'Hand a big, multi-step or file/code task to Hermes on the learner’s PC. Give complete instructions.', args: { task: { t: 'str', req: true, max: 4000 } }, run: (a) => legacy({ type: 'hermes', ...a }) },
    { name: 'build_feature', group: 'control', write: true, doc: 'Ask Claude Code to build a NEW app feature (takes ~10-20 min). Only for changes to the app itself.', args: { title: { t: 'str', req: true, max: 120 }, details: { t: 'str', req: true, max: 2000 } }, run: (a) => legacy({ type: 'build_feature', ...a }) },
    { name: 'app_action', group: 'control', write: true, danger: true, doc: 'Escape hatch: run any older app action by name (set_profile, persona, voice, reply_style, watch, unwatch, run_daily_job, path_step_done, attention, lab, battle, teach_back, open_course, open_topic, plan_moves, set_day). Asks the user first.', args: { type: 'str*', data: { t: 'obj', doc: 'the action’s other fields' } }, run: (a) => legacy({ ...(a.data || {}), type: a.type }) },
  ];

  let REG = null;
  const registry = () => REG || (REG = AC.makeRegistry(DEFS));
  const describe = (s) => `${s.tool}(${Object.entries(s.args || {}).map(([k, v]) => k + '=' + clip(typeof v === 'string' ? v : JSON.stringify(v), 24)).join(', ')})`;

  /** Jarvis entry point. llm(messages)->Promise<text>. Returns {final, steps, stopped, did:[strings]}. */
  async function ask({ text, history = [], llm, signal, onStep, maxSteps = 12, user, persona, memory = [] }) {
    const h = H(), reg = registry();
    const extra = `Today is ${h.today()}.${persona ? ' Voice for the "final" text: ' + persona + '.' : ''}${memory.length ? '\nKnown about the learner: ' + memory.slice(-12).join(' | ') : ''}\nKeep "final" short and specific (exact titles). Do not mention tools or JSON to the user.`;
    const system = AC.systemPrompt(reg, { user, maxSteps, extra });
    const ctx = { confirm: (what) => h.confirm('Jarvis wants to run: ' + what) };
    const out = await AC.run({ llm, reg, goal: text, history, system, maxSteps, ctx, signal, onStep });
    out.did = out.steps.filter((s) => s.ok && s.write).map(describe);
    return out;
  }
  window.LGAgent = { ask, registry, call: (n, a) => AC.call(registry(), n, a, { confirm: (w) => H().confirm('Run: ' + w) }), toolNames: () => registry().names(), DEFS };
})();
