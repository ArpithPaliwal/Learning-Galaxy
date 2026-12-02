/* Learning Galaxy — Agent core (pure logic: no DOM, no network, no app globals).
 * One typed TOOL REGISTRY is the single way any agent (Jarvis, a small local model, Hermes, Claude Code, a script) reads or changes the
 * Galaxy. It is built so that even a weak model succeeds:
 *   - ONE tiny protocol: reply with exactly one JSON object  {"tool":..,"args":{..}}  or  {"final":".."}.
 *   - A forgiving parser (code fences, prose around the JSON, single quotes, trailing commas, flat args, array of calls, alt key names).
 *   - Strict validation WITH repair hints: wrong enum → closest value, typo'd tool → "did you mean", missing arg → example call,
 *     misnamed arg → remapped, "3"/"true"/"tomorrow" → coerced, ambiguous title → candidate ids.
 *   - Tools take ids found by search/list/get (never free-text guesses) and every list is bounded, so the context stays small.
 *   - A loop that feeds each RESULT back, stops repeated calls, caps steps, and refuses destructive tools unless the human confirms.
 * Browser: window.LGAgentCore · Node: module.exports. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(); else root.LGAgentCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ------------------------------------------------------------------ text helpers */
  function lev(a, b) { a = String(a).toLowerCase(); b = String(b).toLowerCase(); const m = a.length, n = b.length; if (!m) return n; if (!n) return m; let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) { const cur = [i]; for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; } return prev[n]; }
  /** Closest candidates to `word` (substring, prefix and edit distance), best first. */
  function closest(word, list, n = 3) {
    const w = String(word || '').toLowerCase(); if (!w) return [];
    return list.map((x) => { const s = String(x).toLowerCase(); const d = s === w ? 0 : s.startsWith(w) || w.startsWith(s) ? 1 : s.includes(w) || w.includes(s) ? 2 : lev(w, s) + 2; return { x, d }; })
      .filter((r) => r.d <= Math.max(4, Math.ceil(w.length / 2))).sort((a, b) => a.d - b.d || String(a.x).localeCompare(String(b.x))).slice(0, n).map((r) => r.x);
  }
  const clip = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

  /** Resolve a human reference (id, exact title, prefix, substring, word overlap) to ONE item of `list`, or explain the ambiguity.
   *  Tool authors use this so a model can pass either an id or roughly a title. */
  function resolveRef(list, ref, opts = {}) {
    const idk = opts.id || 'id', keys = opts.keys || ['title'], what = opts.what || 'item', q = String(ref == null ? '' : ref).trim();
    if (!q) return { error: `Missing ${what} reference.` };
    const label = (x) => keys.map((k) => x[k]).find(Boolean) || x[idk];
    const byId = list.find((x) => String(x[idk]) === q); if (byId) return { item: byId };
    const nq = norm(q);
    const tiers = [
      list.filter((x) => keys.some((k) => norm(x[k]) === nq)),
      list.filter((x) => keys.some((k) => norm(x[k]).startsWith(nq))),
      list.filter((x) => keys.some((k) => norm(x[k]).includes(nq))),
      (() => { const w = nq.split(' ').filter((t) => t.length > 2); if (!w.length) return []; const sc = list.map((x) => ({ x, s: w.filter((t) => keys.some((k) => norm(x[k]).includes(t))).length })).filter((r) => r.s === w.length); return sc.map((r) => r.x); })(),
    ];
    for (const t of tiers) { if (t.length === 1) return { item: t[0] }; if (t.length > 1) return { error: `“${clip(q, 60)}” matches ${t.length} ${what}s. Call again with an exact id.`, candidates: t.slice(0, 5).map((x) => ({ id: x[idk], title: clip(label(x), 80) })) }; }
    const near = closest(nq, list.map((x) => norm(label(x))), 3);
    const cand = near.map((nn) => list.find((x) => norm(label(x)) === nn)).filter(Boolean).slice(0, 3).map((x) => ({ id: x[idk], title: clip(label(x), 80) }));
    return { error: `No ${what} found for “${clip(q, 60)}”. Use search to find the id.`, candidates: cand };
  }

  /* ------------------------------------------------------------------ registry */
  /** spec shapes:  {t:'str'|'int'|'num'|'bool'|'enum'|'date'|'list'|'obj', req, enum:[..], max, min, def, doc}  (shorthand: 'str*' = required string) */
  function parseSpec(s) {
    if (typeof s === 'string') { const m = s.match(/^(str|int|num|bool|date|list|obj|id)(\*)?$/); if (m) return { t: m[1] === 'id' ? 'str' : m[1], req: !!m[2] }; if (s.includes('|')) { const req = s.endsWith('*'); return { t: 'enum', enum: s.replace(/\*$/, '').split('|'), req }; } throw new Error('bad spec ' + s); }
    return Object.assign({ t: 'str' }, s);
  }
  function makeRegistry(defs) {
    const tools = new Map();
    for (const d of defs) {
      if (!/^[a-z][a-z0-9_]{1,40}$/.test(d.name)) throw new Error('bad tool name ' + d.name);
      if (tools.has(d.name)) throw new Error('duplicate tool ' + d.name);
      const args = {}; for (const [k, v] of Object.entries(d.args || {})) args[k] = parseSpec(v);
      tools.set(d.name, { name: d.name, group: d.group || 'misc', doc: d.doc || '', args, write: !!d.write, danger: !!d.danger, example: d.example || null, run: d.run });
    }
    const reg = { tools, names: () => [...tools.keys()] };
    tools.set('help', { name: 'help', group: 'meta', doc: 'List tools, or show one tool in detail (args + example). Use it when unsure.', args: { tool: { t: 'str' } }, write: false, danger: false, example: { tool: 'help', args: { tool: 'atlas_create' } },
      run: (a) => (a.tool ? detail(reg, a.tool) : { tools: catalogLines(reg, {}) }) });
    return reg;
  }
  const sig = (t) => t.name + '(' + Object.entries(t.args).map(([k, s]) => k + (s.req ? '*' : '') + (s.t === 'enum' ? '=' + s.enum.join('|') : s.t === 'int' || s.t === 'num' ? ':' + s.t : s.t === 'bool' ? ':bool' : s.t === 'list' ? '[]' : s.t === 'date' ? ':date' : '')).join(', ') + ')';
  function catalogLines(reg, { groups } = {}) {
    const by = {}; for (const t of reg.tools.values()) if (!groups || groups.includes(t.group) || t.group === 'meta') (by[t.group] = by[t.group] || []).push(t);
    return Object.entries(by).map(([g, ts]) => `[${g}]\n` + ts.map((t) => `${sig(t)}${t.write ? ' ✎' : ''}${t.danger ? ' ⚠asks user' : ''} — ${t.doc}`).join('\n')).join('\n');
  }
  function detail(reg, name) {
    const t = reg.tools.get(name); if (!t) return { error: `Unknown tool “${name}”.`, hint: 'Did you mean: ' + closest(name, reg.names()).join(', ') };
    return { tool: t.name, signature: sig(t), doc: t.doc, args: Object.fromEntries(Object.entries(t.args).map(([k, s]) => [k, [s.t === 'enum' ? 'one of ' + s.enum.join('|') : s.t, s.req ? 'required' : 'optional', s.doc || ''].filter(Boolean).join(' · ')])), example: t.example || exampleFor(t) };
  }
  function exampleFor(t) { const a = {}; for (const [k, s] of Object.entries(t.args)) if (s.req) a[k] = s.t === 'enum' ? s.enum[0] : s.t === 'int' || s.t === 'num' ? 1 : s.t === 'bool' ? true : s.t === 'list' ? ['a'] : s.t === 'date' ? '2026-01-31' : '…'; return { tool: t.name, args: a }; }

  /* ------------------------------------------------------------------ validation + coercion */
  const ALIAS = { name: 'title', heading: 'title', text: 'notes', body: 'notes', description: 'notes', desc: 'notes', content: 'notes', note: 'notes', link: 'url', href: 'url', parent_id: 'parent', parentid: 'parent', parentId: 'parent', target: 'to', source: 'from', q: 'query', search: 'query', term: 'query', limit_results: 'limit', n: 'limit', topic: 'title', label_text: 'label', tag: 'tags' };
  const YES = new Set(['true', 'yes', 'y', '1', 'on']), NO = new Set(['false', 'no', 'n', '0', 'off']);
  function dateWord(v) { const s = String(v).trim().toLowerCase(); const d = new Date(); const f = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s; if (s === 'today') return f(d); if (s === 'tomorrow') { d.setDate(d.getDate() + 1); return f(d); } if (s === 'yesterday') { d.setDate(d.getDate() - 1); return f(d); } return null; }
  function coerce(name, spec, v) {
    if (v == null) return { v: undefined };
    switch (spec.t) {
      case 'str': { if (typeof v === 'object') return { err: `“${name}” must be text, not ${Array.isArray(v) ? 'a list' : 'an object'}.` }; const s = String(v); return { v: spec.max ? s.slice(0, spec.max) : s }; }
      case 'int': case 'num': { const n = typeof v === 'number' ? v : Number(String(v).trim()); if (!Number.isFinite(n)) return { err: `“${name}” must be a number (got “${clip(v, 30)}”).` }; let x = spec.t === 'int' ? Math.round(n) : n; if (spec.min != null) x = Math.max(spec.min, x); if (spec.max != null) x = Math.min(spec.max, x); return { v: x }; }
      case 'bool': { if (typeof v === 'boolean') return { v }; const s = String(v).toLowerCase(); if (YES.has(s)) return { v: true }; if (NO.has(s)) return { v: false }; return { err: `“${name}” must be true or false.` }; }
      case 'date': { const d = dateWord(v); return d ? { v: d } : { err: `“${name}” must be a date like 2026-01-31 (or today/tomorrow).` }; }
      case 'enum': { const s = String(v).trim(); const hit = spec.enum.find((e) => e.toLowerCase() === s.toLowerCase()); if (hit) return { v: hit }; const c = closest(s, spec.enum, 1)[0];
        if (c && lev(s, c) <= 2) return { v: c, note: `“${name}”: “${s}” read as “${c}”` }; return { err: `“${name}” must be one of: ${spec.enum.join(', ')} (got “${clip(s, 30)}”).` }; }
      case 'list': { let a = v; if (typeof a === 'string') a = a.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean); if (!Array.isArray(a)) return { err: `“${name}” must be a list.` }; return { v: a.slice(0, spec.max || 50) }; }
      case 'obj': return typeof v === 'object' ? { v } : { err: `“${name}” must be an object.` };
      default: return { v };
    }
  }
  /** → {ok:true,args,notes} | {ok:false,error,hint} */
  function validate(tool, raw) {
    const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...raw } : {}; const out = {}; const notes = []; const known = Object.keys(tool.args);
    for (const k of Object.keys(input)) {
      if (known.includes(k)) continue; // exact
      const lk = k.toLowerCase(); const direct = known.find((x) => x.toLowerCase() === lk);
      const al = ALIAS[k] || ALIAS[lk]; const near = closest(k, known, 1)[0];
      const to = direct || (al && known.includes(al) && !(al in input) ? al : null) || (near && lev(k, near) <= 2 && !(near in input) ? near : null);
      if (to) { input[to] = input[k]; delete input[k]; notes.push(`argument “${k}” read as “${to}”`); } else if (['confirm', 'reason', 'thought', 'why'].includes(lk)) delete input[k];
      else return { ok: false, error: `Unknown argument “${k}” for ${tool.name}.`, hint: `Valid arguments: ${known.length ? known.join(', ') : '(none)'}. Example: ${JSON.stringify(tool.example || exampleFor(tool))}` };
    }
    for (const [k, spec] of Object.entries(tool.args)) {
      let v = input[k];
      if ((v === undefined || v === null || v === '') && spec.def !== undefined) v = spec.def;
      if (v === undefined || v === null || (v === '' && spec.req && spec.t !== 'str')) { if (spec.req) return { ok: false, error: `Missing required argument “${k}” (${spec.t === 'enum' ? spec.enum.join('|') : spec.t}).`, hint: `Example: ${JSON.stringify(tool.example || exampleFor(tool))}` }; continue; }
      if (v === '' && spec.req) return { ok: false, error: `Argument “${k}” must not be empty.`, hint: `Example: ${JSON.stringify(tool.example || exampleFor(tool))}` };
      const c = coerce(k, spec, v); if (c.err) return { ok: false, error: c.err, hint: `Example: ${JSON.stringify(tool.example || exampleFor(tool))}` }; if (c.note) notes.push(c.note); if (c.v !== undefined) out[k] = c.v;
    }
    return { ok: true, args: out, notes };
  }

  /** Run one tool call with validation, confirmation for destructive tools and error shaping. Never throws. */
  async function call(reg, name, args, ctx = {}) {
    const t = reg.tools.get(String(name || '').trim());
    if (!t) { const c = closest(name, reg.names(), 3); return { ok: false, error: `Unknown tool “${clip(name, 40)}”.`, hint: (c.length ? `Did you mean: ${c.join(', ')}? ` : '') + 'Call help to list the tools.' }; }
    const v = validate(t, args); if (!v.ok) return v;
    if (t.danger) { const okc = ctx.confirm ? await ctx.confirm(`${t.name} ${JSON.stringify(v.args).slice(0, 300)}`, t) : false; if (!okc) return { ok: false, error: 'The user did not approve this action.', hint: 'Do not retry. Tell the user what you wanted to do and ask whether to proceed.' }; }
    try { const r = await t.run(v.args, ctx); if (r && r.ok === false) return { ok: false, error: r.error || 'failed', hint: r.hint, candidates: r.candidates }; const res = r && r.ok === true && 'result' in r ? r.result : r; return { ok: true, result: res === undefined ? 'done' : res, ...(v.notes.length ? { notes: v.notes } : {}), write: t.write }; }
    catch (e) { return { ok: false, error: clip(e && e.message || e, 200), hint: 'Check the arguments (ids must come from search/list/get) and try once more, or explain the problem.' }; }
  }

  /* ------------------------------------------------------------------ parser for model output */
  function balanced(text, from) { // first balanced {...} or [...] at/after `from`, string-aware
    for (let i = from; i < text.length; i++) { const c = text[i]; if (c !== '{' && c !== '[') continue; const open = c, close = c === '{' ? '}' : ']'; let depth = 0, str = null;
      for (let j = i; j < text.length; j++) { const d = text[j]; if (str) { if (d === '\\') j++; else if (d === str) str = null; continue; } if (d === '"' || d === "'") { str = d; continue; } if (d === open) depth++; else if (d === close) { depth--; if (!depth) return { s: text.slice(i, j + 1), end: j + 1 }; } } return { s: text.slice(i), end: text.length, open: true }; }
    return null;
  }
  function repairJson(s) {
    let t = s.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\/\/[^\n]*/g, '');
    try { return JSON.parse(t); } catch (e) { /* fall through */ }
    t = t.replace(/,\s*([}\]])/g, '$1').replace(/\bTrue\b/g, 'true').replace(/\bFalse\b/g, 'false').replace(/\bNone\b/g, 'null');
    try { return JSON.parse(t); } catch (e) { /* fall through */ }
    if (!/"/.test(t) || /'[^']*'\s*:/.test(t)) t = t.replace(/'/g, '"');
    t = t.replace(/([{,]\s*)([A-Za-z_][\w-]*)\s*:/g, '$1"$2":').replace(/,\s*([}\]])/g, '$1');
    try { return JSON.parse(t); } catch (e) { /* fall through */ }
    // truncated output: close open strings/brackets
    let u = t, str = false, stack = []; for (let i = 0; i < u.length; i++) { const c = u[i]; if (str) { if (c === '\\') i++; else if (c === '"') str = false; continue; } if (c === '"') str = true; else if (c === '{' || c === '[') stack.push(c); else if (c === '}' || c === ']') stack.pop(); }
    if (stack.length || str) { u = u + (str ? '"' : '') + stack.reverse().map((c) => (c === '{' ? '}' : ']')).join(''); try { return JSON.parse(u.replace(/,\s*([}\]])/g, '$1')); } catch (e) { /* give up */ } }
    return undefined;
  }
  const TOOL_KEYS = ['tool', 'name', 'action', 'function', 'command', 'type', 'tool_name', 'call'], ARG_KEYS = ['args', 'arguments', 'parameters', 'params', 'input', 'inputs'], FINAL_KEYS = ['final', 'answer', 'say', 'reply', 'response', 'message', 'done', 'result_text'];
  function toCall(o) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
    const tk = TOOL_KEYS.find((k) => typeof o[k] === 'string' && o[k]);
    if (tk && !['final', 'done', 'answer', 'finish', 'reply'].includes(String(o[tk]).toLowerCase())) { const ak = ARG_KEYS.find((k) => o[k] && (typeof o[k] === 'object' || (typeof o[k] === 'string' && o[k].trim().startsWith('{')))); let args = ak ? o[ak] : null;
      if (typeof args === 'string') { try { args = JSON.parse(args); } catch (e) { args = null; } }
      if (!args) { args = {}; for (const [k, v] of Object.entries(o)) if (k !== tk && !ARG_KEYS.includes(k) && !FINAL_KEYS.includes(k)) args[k] = v; }
      return { kind: 'call', tool: String(o[tk]).trim(), args }; }
    if (tk) { const ak = ARG_KEYS.find((k) => o[k] != null); const v = ak ? (typeof o[ak] === 'object' ? o[ak].text || o[ak].message || o[ak].answer || o[ak].final || JSON.stringify(o[ak]) : o[ak]) : null; if (v != null) return { kind: 'final', text: String(v) }; }
    const fk = FINAL_KEYS.find((k) => o[k] !== undefined && o[k] !== false && o[k] !== null); if (fk) return { kind: 'final', text: typeof o[fk] === 'string' ? o[fk] : JSON.stringify(o[fk]) };
    return null;
  }
  /** → {kind:'calls',calls:[{tool,args}]} | {kind:'final',text} | {kind:'prose',text} | {kind:'error',error} */
  function parseStep(raw) {
    const text = String(raw == null ? '' : raw).replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    if (!text) return { kind: 'error', error: 'empty reply' };
    const fenced = [...text.matchAll(/```(?:json|actions?|tool)?\s*([\s\S]*?)```/gi)].map((m) => m[1]); const sources = fenced.length ? fenced : [text];
    for (const src of sources) { let from = 0; for (let k = 0; k < 4; k++) { const b = balanced(src, from); if (!b) break; from = b.end; const val = repairJson(b.s); if (val === undefined) continue;
      if (Array.isArray(val)) { const calls = val.map(toCall).filter((c) => c && c.kind === 'call'); if (calls.length) return { kind: 'calls', calls: calls.slice(0, 5).map(({ tool, args }) => ({ tool, args })) }; const f = val.map(toCall).find((c) => c && c.kind === 'final'); if (f) return f; continue; }
      const c = toCall(val); if (c) return c.kind === 'call' ? { kind: 'calls', calls: [{ tool: c.tool, args: c.args }] } : c; } }
    if (/[{[]/.test(text) && /"(tool|final|args)"/.test(text)) return { kind: 'error', error: 'could not read the JSON' };
    return { kind: 'prose', text };
  }

  /* ------------------------------------------------------------------ prompt */
  const FEWSHOT = `Example 1 — the user says "add a note about RAG under AI"
{"tool":"atlas_search","args":{"query":"AI"}}
RESULT: {"ok":true,"result":[{"id":"k-abc12","title":"AI Curriculum","type":"area"}]}
{"tool":"atlas_create","args":{"title":"RAG","type":"topic","parent":"k-abc12","notes":"Retrieval-augmented generation"}}
RESULT: {"ok":true,"result":{"id":"k-x9y8z","title":"RAG"}}
{"final":"Added “RAG” under AI Curriculum."}

Example 2 — a tool fails, read the hint and fix the call
{"tool":"task_add","args":{"title":"Read paper","due":"friday"}}
RESULT: {"ok":false,"error":"“due” must be a date like 2026-01-31 (or today/tomorrow).","hint":"Example: ..."}
{"tool":"task_add","args":{"title":"Read paper","due":"2026-12-04"}}
RESULT: {"ok":true,"result":"added"}
{"final":"Task added for 4 Dec."}`;
  function systemPrompt(reg, o = {}) {
    return `You operate the app “Learning Galaxy” for ${o.user || 'the learner'} by calling tools. Reply with EXACTLY ONE JSON object and nothing else (no prose, no markdown).
Call a tool:  {"tool":"<name>","args":{...}}
Finish:       {"final":"<short answer or summary for the user>"}
Rules
1. One tool call per reply, then wait for RESULT. Never invent ids, titles or URLs: find them with search/list/get and copy them exactly.
2. If RESULT has "ok":false, read "error" and "hint", fix the call, and try again (at most twice), otherwise explain in "final".
3. Questions about the user's data: read first (search/get/list/overview), then answer in "final" using only what you read.
4. After changing something, finish with one sentence saying exactly what changed. Do not claim anything you did not do.
5. If the request is unclear, or a tool says the user did not approve, finish by asking one short question.
6. Use as few steps as possible (the limit is ${o.maxSteps || 12}). For plain chat with no data needed, answer directly with {"final":"..."}.
Tools (* = required, ✎ = changes data; call help with {"tool":"name"} for details):
${catalogLines(reg, o)}
${FEWSHOT}${o.extra ? '\n' + o.extra : ''}`;
  }

  /* ------------------------------------------------------------------ the loop */
  const stable = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((y) => [y, x[y]])) : x));
  /** Drive `llm(messages)->text` through the tools until it says final. `ctx` is handed to every tool (and may hold confirm()). Never throws. */
  /** Keep the conversation small for small / rate-limited models: system + goal + the last few exchanges verbatim, older steps
   *  folded into one line each ("step 2: atlas_search ok"). maxChars ≈ 4 chars per token. */
  function compact(msgs, head, maxChars) {
    const size = (m) => m.reduce((n, x) => n + String(x.content).length, 0); if (size(msgs) <= maxChars) return msgs;
    const keepTail = 6; const pre = msgs.slice(0, head), mid = msgs.slice(head, Math.max(head, msgs.length - keepTail)), tail = msgs.slice(Math.max(head, msgs.length - keepTail));
    const lines = []; for (let i = 0; i < mid.length; i++) { const m = mid[i]; if (m.role !== 'assistant') continue; const p = parseStep(m.content); const obs = mid[i + 1] && /^RESULT: /.test(mid[i + 1].content) ? mid[i + 1].content : '';
      const ok = /"ok":true/.test(obs) ? 'ok' : /"ok":false/.test(obs) ? 'failed' : ''; if (p.kind === 'calls') lines.push(p.calls.map((c) => c.tool + ' ' + clip(stable(c.args || {}), 90)).join(' + ') + ' → ' + ok + (ok === 'ok' ? ' ' + clip(obs.replace(/^RESULT: /, ''), 140) : '')); }
    const out = [...pre, ...(lines.length ? [{ role: 'user', content: 'EARLIER STEPS (summarised):\n' + lines.map((l, i) => (i + 1) + '. ' + l).join('\n') }, { role: 'assistant', content: '{"tool":"help","args":{}}' }, { role: 'user', content: 'RESULT: {"ok":true,"result":"continue from where you were"}' }] : []), ...tail];
    // never start the tail with a dangling RESULT
    return out;
  }
  async function run({ llm, reg, goal, history = [], system, maxSteps = 12, ctx = {}, onStep, maxObs = 1800, signal, maxChars = 24000 }) {
    const steps = []; const seen = new Map(); let badParse = 0, errRun = 0, prose = 0;
    let msgs = [{ role: 'user', content: system || systemPrompt(reg, { maxSteps }) }, ...history, { role: 'user', content: String(goal) }]; const head = msgs.length;
    const obs = (o) => { let s = stable(o); if (s.length > maxObs) s = s.slice(0, maxObs - 60) + `…(truncated, ${s.length - maxObs + 60} more chars; narrow the query or use limit)`; return 'RESULT: ' + s; };
    for (let i = 0; i < maxSteps; i++) {
      if (signal && signal.aborted) return { final: '(stopped)', steps, stopped: 'aborted' };
      msgs = compact(msgs, head, maxChars);
      let raw; try { raw = await llm(msgs.map((m) => ({ ...m })), { step: i }); } catch (e) { return { final: '', steps, stopped: 'llm_error', error: String(e && e.message || e) }; }
      const p = parseStep(raw);
      if (p.kind === 'final') return { final: p.text, steps, stopped: 'final' };
      if (p.kind === 'prose') { prose++; if (prose >= 2 || (steps.length && prose >= 1)) return { final: p.text, steps, stopped: steps.length ? 'final' : 'prose' };
        msgs.push({ role: 'assistant', content: String(raw).slice(0, 2000) }, { role: 'user', content: 'FORMAT ERROR: reply with exactly one JSON object, e.g. {"tool":"overview","args":{}} to act, or {"final":"your answer"} to answer.' }); continue; }
      if (p.kind === 'error') { badParse++; if (badParse >= 3) return { final: '', steps, stopped: 'unparseable', error: p.error };
        msgs.push({ role: 'assistant', content: String(raw).slice(0, 2000) }, { role: 'user', content: `FORMAT ERROR: ${p.error}. Reply with ONE valid JSON object: {"tool":"name","args":{...}} or {"final":"..."}.` }); continue; }
      badParse = 0; prose = 0; msgs.push({ role: 'assistant', content: String(raw).slice(0, 2000) });
      const results = [];
      for (const c of p.calls) {
        const key = c.tool + stable(c.args || {}); const n = (seen.get(key) || 0) + 1; seen.set(key, n);
        let r;
        if (n >= 3) { return { final: 'I kept repeating the same step without progress, so I stopped. Tell me what to change.', steps, stopped: 'loop' }; }
        if (n === 2) r = { ok: false, error: 'You already made this exact call.', hint: 'Do not repeat it. Use the earlier RESULT, call a different tool, or give {"final":...}.' };
        else r = await call(reg, c.tool, c.args || {}, ctx);
        steps.push({ i, tool: c.tool, args: c.args, ok: r.ok, result: r.ok ? r.result : undefined, error: r.ok ? undefined : r.error, write: !!r.write });
        if (onStep) { try { onStep(steps[steps.length - 1]); } catch (e) { /* UI must not break the loop */ } }
        results.push(r); if (!r.ok) break;
      }
      errRun = results.some((r) => !r.ok) ? errRun + 1 : 0;
      if (errRun >= 5) return { final: 'I could not complete this: ' + (results[results.length - 1].error || 'repeated errors') + '.', steps, stopped: 'errors' };
      msgs.push({ role: 'user', content: obs(results.length === 1 ? results[0] : results) + (i === maxSteps - 2 ? '\n(You have 1 step left: give {"final":...} next.)' : '') });
    }
    return { final: steps.length ? `I ran out of steps (${maxSteps}). Done so far: ${steps.filter((s) => s.ok && s.write).map((s) => s.tool).join(', ') || 'nothing changed'}. Ask me to continue.` : 'I ran out of steps before finishing.', steps, stopped: 'max_steps' };
  }

  return { compact, lev, closest, resolveRef, makeRegistry, call, validate, parseStep, repairJson, systemPrompt, catalogLines, detail, run, norm, clip };
});
