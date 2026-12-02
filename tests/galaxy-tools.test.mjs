// Headless agent tools (for Hermes / Claude Code / small models) against an in-memory store with the real protocol.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { makeTools } from '../scripts/galaxy-tools.mjs';
const require = createRequire(import.meta.url); const AC = require('../app/lg-agent-core.js'), K = require('../app/lg-knowledge-core.js');

function mem() { const cols = { knowledge: {}, tasks: {}, topics: {}, categories: { c1: { name: 'LLMs' } } }; return { cols, store: { all: async (c) => JSON.parse(JSON.stringify(cols[c] || {})), put: async (c, id, d) => { (cols[c] = cols[c] || {})[id] = JSON.parse(JSON.stringify(d)); }, del: async (c, id) => { delete cols[c][id]; } } }; }
const run = (reg, tool, args, ctx = {}) => AC.call(reg, tool, args, ctx);

test('create → nest → link → search → edit → resource, all through the typed tools; stable ids; hierarchy and links persist', async () => {
  const { cols, store } = mem(); const reg = makeTools(store);
  const a = (await run(reg, 'atlas_create', { title: 'AI Curriculum', type: 'area' })).result; assert.match(a.id, /^k-/);
  const t = (await run(reg, 'atlas_create', { title: 'Transformers', parent: 'AI Curriculum', notes: 'attention is all you need' })).result; assert.equal(t.parent, a.id);
  const r = (await run(reg, 'atlas_create', { title: 'RAG', parent: a.id, tags: 'llm, retrieval' })).result;
  assert.equal((await run(reg, 'atlas_link', { from: 'RAG', to: 'Transformers', label: 'builds on' })).ok, true);
  assert.equal((await run(reg, 'atlas_link', { from: 'RAG', to: 'Transformers', label: 'builds on' })).result, 'already linked');
  assert.equal((await run(reg, 'atlas_search', { query: 'attention' })).result[0].id, t.id);
  assert.equal((await run(reg, 'atlas_edit', { id: t.id, status: 'active', progress: '40', append_notes: 'more' })).ok, true);
  assert.equal((await run(reg, 'atlas_add_resource', { id: t.id, url: 'https://arxiv.org/abs/1706.03762', label: 'paper' })).ok, true);
  assert.equal((await run(reg, 'atlas_add_resource', { id: t.id, url: 'javascript:x' })).ok, false);
  const g = (await run(reg, 'atlas_get', { id: 'Transformers' })).result; assert.equal(g.progress, 40); assert.match(g.notes, /attention is all you need\n\nmore/); assert.equal(g.links.length, 1); assert.equal(g.related_from[0].label, 'builds on'); assert.equal(g.domain, 'llm');
  assert.deepEqual(Object.keys(cols.knowledge).sort(), [a.id, t.id, r.id].sort()); assert.equal(K.health(Object.entries(cols.knowledge).map(([id, d]) => K.normalize(d, id))).length, 0);
  assert.deepEqual((await run(reg, 'atlas_tree', {})).result.map((x) => x.children.length), [2]);
  assert.equal((await run(reg, 'atlas_move', { id: 'RAG', parent: '' })).ok, true); assert.equal(cols.knowledge[r.id].parent, null);
  assert.equal((await run(reg, 'atlas_move', { id: 'AI Curriculum', parent: 'Transformers' })).ok, false, 'cannot move an item inside its own descendant');
});

test('errors guide the agent; ambiguity returns candidates; delete needs the human and keeps children', async () => {
  const { cols, store } = mem(); const reg = makeTools(store); await run(reg, 'atlas_create', { title: 'Alpha one' }); await run(reg, 'atlas_create', { title: 'Alpha two' });
  const amb = await run(reg, 'atlas_get', { id: 'alpha' }); assert.equal(amb.ok, false); assert.equal(amb.candidates.length, 2);
  assert.match((await run(reg, 'atlas_creat', {})).hint, /atlas_create/);
  const bad = await run(reg, 'atlas_create', { title: 'x', type: 'bananas' }); assert.match(bad.error, /one of/);
  const [p] = Object.keys(cols.knowledge); await run(reg, 'atlas_create', { title: 'Kid', parent: p });
  assert.equal((await run(reg, 'atlas_delete', { id: p })).ok, false); assert.equal(Object.keys(cols.knowledge).length, 3);
  assert.equal((await run(reg, 'atlas_delete', { id: p }, { confirm: async () => true })).ok, true); assert.equal(Object.keys(cols.knowledge).length, 2);
  const kid = Object.values(cols.knowledge).find((d) => d.title === 'Kid'); assert.equal(kid.parent, null, 'children move up, nothing is lost');
});

test('a sloppy small model can drive the headless tools through the same loop', async () => {
  const { cols, store } = mem(); const reg = makeTools(store); const replies = ["Okay: {'tool':'task_add','args':{'name':'Read paper','due':'tomorrow'}}", '{"tool":"topic_add","args":{"title":"Quantization","category":"llms","status":"Learning"}}', 'All done!'];
  let i = 0; const out = await AC.run({ llm: async () => replies[Math.min(i++, 2)], reg, goal: 'add a task and a topic' });
  assert.equal(out.stopped, 'final'); assert.equal(Object.values(cols.tasks)[0].title, 'Read paper'); const tp = Object.values(cols.topics)[0]; assert.equal(tp.cat, 'c1'); assert.equal(tp.status, 'learning');
});

test('headless search understands everyday phrasing without a model', async () => {
  const { store } = mem(); const reg = makeTools(store);
  await run(reg, 'atlas_create', { title: 'Self-attention', notes: 'query key value' }); await run(reg, 'atlas_create', { title: 'Load balancing' });
  const r = (await run(reg, 'atlas_search', { query: 'how do models decide which words to focus on' })).result; assert.equal(r[0].title, 'Self-attention'); assert.equal(r[0].match, 'concept');
});
