// The agent protocol: parsing sloppy model output, validation with repair hints, the loop's safety rails.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const A = createRequire(import.meta.url)('../app/lg-agent-core.js');

function world() {
  const db = { items: [{ id: 'k-1', title: 'AI Curriculum', type: 'area' }, { id: 'k-2', title: 'Transformers', type: 'topic' }, { id: 'k-3', title: 'Transformer Math', type: 'topic' }], tasks: [], deleted: [] };
  const reg = A.makeRegistry([
    { name: 'atlas_search', group: 'atlas', doc: 'Find items by words.', args: { query: 'str*', limit: { t: 'int', min: 1, max: 20, def: 5 } }, run: (a) => db.items.filter((i) => A.norm(i.title).includes(A.norm(a.query))).slice(0, a.limit) },
    { name: 'atlas_create', group: 'atlas', write: true, doc: 'Create an item.', args: { title: 'str*', type: 'area|topic|concept|resource', parent: 'str', notes: 'str', tags: 'list' }, run: (a) => { let parent = null; if (a.parent) { const r = A.resolveRef(db.items, a.parent, { what: 'item' }); if (r.error) return { ok: false, ...r }; parent = r.item.id; } const it = { id: 'k-' + (db.items.length + 1), title: a.title, type: a.type || 'topic', parent, tags: a.tags || [] }; db.items.push(it); return { id: it.id, title: it.title }; } },
    { name: 'task_add', group: 'tasks', write: true, doc: 'Add a task.', args: { title: 'str*', due: 'date', minutes: 'int' }, run: (a) => { db.tasks.push(a); return 'added'; } },
    { name: 'atlas_delete', group: 'atlas', write: true, danger: true, doc: 'Delete an item.', args: { id: 'str*' }, run: (a) => { db.deleted.push(a.id); return 'deleted'; } },
    { name: 'boom', group: 'misc', doc: 'always throws', args: {}, run: () => { throw new Error('kaboom'); } },
  ]);
  return { db, reg };
}
const script = (replies) => { const seen = []; let i = 0; const llm = async (m) => { seen.push(m); return replies[Math.min(i++, replies.length - 1)]; }; llm.seen = seen; return llm; };

test('parser: accepts clean JSON, fences, prose around JSON, single quotes, trailing commas, flat args, arrays and alt key names', () => {
  const ok = (raw, tool, args) => { const p = A.parseStep(raw); assert.equal(p.kind, 'calls', raw); assert.equal(p.calls[0].tool, tool); if (args) assert.deepEqual(p.calls[0].args, args); };
  ok('{"tool":"task_add","args":{"title":"x"}}', 'task_add', { title: 'x' });
  ok('Sure! I will do it.\n```json\n{"tool":"task_add","args":{"title":"x",}}\n```', 'task_add', { title: 'x' });
  ok("{'tool': 'task_add', 'args': {'title': 'x'}}", 'task_add', { title: 'x' });
  ok('{tool: "task_add", args: {title: "x"}}', 'task_add', { title: 'x' });
  ok('{"tool":"task_add","title":"x","minutes":"20"}', 'task_add', { title: 'x', minutes: '20' });
  ok('{"action":"task_add","parameters":{"title":"x"}}', 'task_add', { title: 'x' });
  ok('{"name":"task_add","arguments":"{\\"title\\":\\"x\\"}"}', 'task_add', { title: 'x' });
  ok('<think>hmm</think>{"tool":"task_add","args":{"title":"x"}}', 'task_add');
  ok('{"tool":"task_add","args":{"title":"x","minutes":5', 'task_add', { title: 'x', minutes: 5 });
  const arr = A.parseStep('[{"tool":"a","args":{}},{"tool":"b","args":{}}]'); assert.deepEqual(arr.calls.map((c) => c.tool), ['a', 'b']);
  assert.deepEqual(A.parseStep('{"final":"done"}'), { kind: 'final', text: 'done' });
  assert.equal(A.parseStep('{"answer":"42"}').text, '42'); assert.equal(A.parseStep('{"tool":"final","args":{"text":"bye"}}').text, 'bye');
  assert.equal(A.parseStep('Just a sentence.').kind, 'prose'); assert.equal(A.parseStep('').kind, 'error'); assert.equal(A.parseStep('{"tool": ').kind, 'error');
});

test('validation: coerces types, maps misnamed args, fixes near-miss enums, and explains everything else with an example', () => {
  const { reg } = world(); const t = reg.tools.get('task_add'), c = reg.tools.get('atlas_create');
  assert.deepEqual(A.validate(t, { title: 'x', minutes: '25', due: 'tomorrow' }).args.minutes, 25);
  assert.match(A.validate(t, { title: 'x', due: 'tomorrow' }).args.due, /^\d{4}-\d{2}-\d{2}$/);
  const v = A.validate(c, { name: 'Hello', type: 'topics', tags: 'a, b', description: 'd' }); assert.equal(v.ok, true); assert.deepEqual(v.args, { title: 'Hello', type: 'topic', tags: ['a', 'b'], notes: 'd' }); assert.ok(v.notes.length >= 2);
  const bad = A.validate(c, { type: 'topic' }); assert.equal(bad.ok, false); assert.match(bad.error, /title/); assert.match(bad.hint, /Example/);
  const e = A.validate(c, { title: 'x', type: 'banana' }); assert.equal(e.ok, false); assert.match(e.error, /one of: area, topic/);
  assert.equal(A.validate(t, { title: 'x', due: 'whenever' }).ok, false);
  assert.match(A.validate(t, { title: 'x', colour: 'red' }).error, /Unknown argument/);
  assert.equal(A.validate(t, { title: 'x', confirm: true }).ok, true, 'a model cannot smuggle a confirm flag; it is simply ignored');
});

test('call: unknown tools get "did you mean", throwing tools become errors, dangerous tools need the human', async () => {
  const { reg, db } = world();
  const u = await A.call(reg, 'atlas_serch', {}); assert.equal(u.ok, false); assert.match(u.hint, /atlas_search/);
  const b = await A.call(reg, 'boom', {}); assert.equal(b.ok, false); assert.match(b.error, /kaboom/);
  assert.equal((await A.call(reg, 'atlas_delete', { id: 'k-1' })).ok, false); assert.deepEqual(db.deleted, []);
  assert.equal((await A.call(reg, 'atlas_delete', { id: 'k-1', confirm: true })).ok, false, 'confirm:true from the model is not approval');
  assert.equal((await A.call(reg, 'atlas_delete', { id: 'k-1' }, { confirm: async () => false })).ok, false);
  assert.equal((await A.call(reg, 'atlas_delete', { id: 'k-1' }, { confirm: async () => true })).ok, true); assert.deepEqual(db.deleted, ['k-1']);
  assert.ok((await A.call(reg, 'help', {})).result.tools.includes('atlas_create(')); assert.equal((await A.call(reg, 'help', { tool: 'task_add' })).result.signature, 'task_add(title*, due:date, minutes:int)');
});

test('resolveRef: id, exact, prefix and unique-substring titles resolve; ambiguity returns candidate ids', () => {
  const { db } = world(); const r = (q) => A.resolveRef(db.items, q);
  assert.equal(r('k-2').item.id, 'k-2'); assert.equal(r('transformers').item.id, 'k-2'); assert.equal(r('AI Curr').item.id, 'k-1'); assert.equal(r('math').item.id, 'k-3');
  const amb = r('transformer'); assert.ok(amb.error && amb.candidates.length === 2); assert.ok(r('zzz').error);
});

test('loop: a well-behaved model does search → create → final, and each RESULT is fed back', async () => {
  const { reg, db } = world(); const llm = script(['{"tool":"atlas_search","args":{"query":"AI"}}', '{"tool":"atlas_create","args":{"title":"RAG","type":"topic","parent":"k-1"}}', '{"final":"Added RAG."}']);
  const out = await A.run({ llm, reg, goal: 'add RAG under AI' });
  assert.equal(out.stopped, 'final'); assert.equal(out.final, 'Added RAG.'); assert.equal(db.items.at(-1).parent, 'k-1'); assert.equal(out.steps.length, 2);
  assert.match(llm.seen[1].at(-1).content, /^RESULT: .*"ok":true.*AI Curriculum/); assert.match(llm.seen[0][0].content, /atlas_create\(title\*/);
});

test('loop: a SLOPPY small model still succeeds (fenced prose, typo’d tool, bad enum, wrong arg names, repeats, prose answer)', async () => {
  const { reg, db } = world();
  const llm = script([
    'Okay, let me look. ```json\n{"tool":"atlas_serch","args":{"q":"ai"}}\n```',            // typo + alias
    "{'tool': 'atlas_search', 'args': {'q': 'ai'}}",                                        // single quotes, alias q→query
    '{"tool":"atlas_create","args":{"name":"RAG","type":"Topics","parent":"AI Curriculum"}}', // alias, enum near miss, title as parent
    'Done! I created it.',                                                                  // prose instead of final (after steps → accepted)
  ]);
  const out = await A.run({ llm, reg, goal: 'add RAG under AI' });
  assert.equal(out.stopped, 'final'); assert.equal(db.items.at(-1).title, 'RAG'); assert.equal(db.items.at(-1).parent, 'k-1'); assert.equal(db.items.at(-1).type, 'topic');
  assert.equal(out.steps[0].ok, false); assert.match(llm.seen[1].at(-1).content, /Did you mean: atlas_search/);
});

test('loop: errors carry hints, ambiguity returns candidate ids the model can use', async () => {
  const { reg, db } = world();
  const llm = script(['{"tool":"atlas_create","args":{"title":"Attention","parent":"transformer"}}', '{"tool":"atlas_create","args":{"title":"Attention","parent":"k-2"}}', '{"final":"ok"}']);
  const out = await A.run({ llm, reg, goal: 'x' }); assert.equal(db.items.at(-1).parent, 'k-2');
  assert.match(llm.seen[1].at(-1).content, /matches 2 items/); assert.match(llm.seen[1].at(-1).content, /"id":"k-2"/);
  assert.equal(out.steps[0].ok, false); assert.equal(out.steps[1].ok, true);
});

test('loop safety: repeated identical calls are cut off, unparseable replies stop, the step cap holds, delete needs the human', async () => {
  const { reg, db } = world();
  const rep = await A.run({ llm: script(['{"tool":"atlas_search","args":{"query":"AI"}}']), reg, goal: 'x', maxSteps: 10 }); assert.equal(rep.stopped, 'loop'); assert.ok(rep.steps.length <= 2);
  const junk = await A.run({ llm: script(['{"tool": ']), reg, goal: 'x' }); assert.equal(junk.stopped, 'unparseable');
  const many = await A.run({ llm: script([1, 2, 3, 4, 5, 6].map((n) => `{"tool":"task_add","args":{"title":"t${n}"}}`)), reg, goal: 'x', maxSteps: 4 }); assert.equal(many.stopped, 'max_steps'); assert.equal(db.tasks.length, 4);
  const del = await A.run({ llm: script(['{"tool":"atlas_delete","args":{"id":"k-3"}}', '{"final":"Ask the user."}']), reg, goal: 'delete', ctx: {} }); assert.deepEqual(db.deleted, []); assert.equal(del.steps[0].ok, false);
  const prose = await A.run({ llm: script(['I think so.', 'Still just talking.']), reg, goal: 'x' }); assert.equal(prose.stopped, 'prose');
  const dead = await A.run({ llm: async () => { throw new Error('network'); }, reg, goal: 'x' }); assert.equal(dead.stopped, 'llm_error');
});

test('large results are truncated before they reach a small model; batches of calls stop at the first error', async () => {
  const reg = A.makeRegistry([{ name: 'big', group: 'x', doc: '', args: {}, run: () => Array.from({ length: 500 }, (_, i) => ({ id: 'id' + i, title: 'item ' + i })) }, { name: 'fail', group: 'x', doc: '', args: {}, run: () => ({ ok: false, error: 'nope' }) }, { name: 'ok', group: 'x', doc: '', args: {}, run: () => 'fine' }]);
  const llm = script(['{"tool":"big","args":{}}', '[{"tool":"fail","args":{}},{"tool":"ok","args":{}}]', '{"final":"k"}']); const out = await A.run({ llm, reg, goal: 'x', maxObs: 500 });
  assert.match(llm.seen[1].at(-1).content, /truncated/); assert.ok(llm.seen[1].at(-1).content.length < 700);
  assert.equal(out.steps.filter((s) => s.tool === 'ok').length, 0, 'second call in the batch is skipped after a failure');
});

test('system prompt is compact enough for a small model and lists every tool once', () => {
  const { reg } = world(); const p = A.systemPrompt(reg, { maxSteps: 12 });
  for (const n of reg.names()) assert.equal(p.split(n + '(').length - 1, 1, n); assert.ok(p.length < 4500, 'prompt length ' + p.length);
});

test('long runs are compacted for small models: older steps folded into a summary, recent ones verbatim, goal always kept', async () => {
  let n = 0; const reg = A.makeRegistry([{ name: 'big', group: 'x', doc: '', args: { k: 'int' }, run: (a) => 'x'.repeat(1500) + a.k }]); const sizes = [];
  const llm = async (msgs) => { sizes.push(msgs.reduce((t, m) => t + m.content.length, 0)); assert.equal(msgs[1].content, 'do it', 'goal kept'); n++; return n < 10 ? `{"tool":"big","args":{"k":${n}}}` : '{"final":"done"}'; };
  const out = await A.run({ llm, reg, goal: 'do it', system: 'SYS', maxChars: 9000 }); assert.equal(out.final, 'done');
  assert.ok(Math.max(...sizes) < 9000 + 2600, 'stays near the budget: ' + Math.max(...sizes));
  const last = A.compact([{ role: 'user', content: 'SYS' }, { role: 'user', content: 'goal' }, ...Array.from({ length: 10 }, (_, i) => [{ role: 'assistant', content: `{"tool":"big","args":{"k":${i}}}` }, { role: 'user', content: 'RESULT: {"ok":true,"result":"' + 'y'.repeat(2000) + '"}' }]).flat()], 2, 5000);
  assert.match(last[2].content, /EARLIER STEPS/); assert.match(last[2].content, /1\. big \{"k":0\} → ok/); assert.equal(last.length, 2 + 3 + 6);
});
