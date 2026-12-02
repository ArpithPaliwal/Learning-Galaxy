// Meaning search: ranking, concept expansion and the fallback when no model is available.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const S = createRequire(import.meta.url)('../app/lg-semantic-core.js');

const docs = [
  { id: 'sa', text: 'Self-attention. Each token weighs every other token using query, key and value projections.' },
  { id: 'rnn', text: 'Recurrent networks. Sequential processing, hidden state, LSTM.' },
  { id: 'rag', text: 'RAG retrieval-augmented generation. Chunk, embed and retrieve documents for the prompt.' },
  { id: 'q', text: 'Quantization. Store weights in 8 or 4 bits.' },
  { id: 'lb', text: 'Load balancing. Spread requests across servers.' },
  { id: 'bs', text: 'Binary search on a sorted array.' },
];

test('without a model, everyday phrasing still finds the right concept (concept expansion)', () => {
  const top = (q) => (S.rank(q, docs)[0] || {}).id;
  assert.equal(top('how do models decide which words to focus on'), 'sa');
  assert.equal(top('let the chatbot answer from my own pdfs'), 'rag');
  assert.equal(top('make the model smaller so it fits on my laptop'), 'q');
  assert.equal(top('my website gets too much traffic for one server'), 'lb');
  assert.equal(top('find a number quickly in a sorted list'), 'bs');
  assert.equal(top('binary search'), 'bs', 'exact words still win');
  assert.deepEqual(S.rank('zebra migration patterns', docs), [], 'unrelated queries return nothing');
});

test('with vectors, meaning outranks word overlap; unrelated vectors are cut by the threshold; results are labelled', () => {
  const v = (a) => Float32Array.from(a); const D = docs.slice(0, 3).map((d, i) => ({ ...d, vec: v([i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0]) }));
  const r = S.rank('something about focus', D, { qVec: v([0.9, 0.1, 0]) }); assert.equal(r[0].id, 'sa'); assert.equal(r[0].why, 'both');
  const r2 = S.rank('hidden state machines', D, { qVec: v([0.05, 0.95, 0]) }); assert.equal(r2[0].id, 'rnn');
  assert.ok(!S.rank('unrelated', D, { qVec: v([0, 0, 0.1]) }).some((x) => x.id === 'sa'), 'below the similarity floor is dropped');
  assert.ok(S.rank('q', D, { qVec: v([1, 0, 0]) }).every((x) => ['meaning', 'words', 'both'].includes(x.why)));
});

test('helpers: cosine, stable cache keys, bounded item text', () => {
  assert.equal(S.cosine([1, 0], [1, 0]), 1); assert.equal(S.cosine([1, 0], [0, 1]), 0); assert.equal(S.cosine([0, 0], [1, 1]), 0);
  assert.equal(S.hashText('abc'), S.hashText('abc')); assert.notEqual(S.hashText('abc'), S.hashText('abd'));
  const t = S.itemText({ title: 'T', notes: 'n'.repeat(5000), meta: { tags: ['a', 'b'] }, links: [{ label: 'L' }] }); assert.ok(t.startsWith('T. a b. ') && t.length < 900);
  assert.deepEqual(S.expand('my site has too much traffic').slice(0, 2), ['scalability', 'load balancing']);
});

test('“everything about fine tuning” pulls in LoRA, RLHF and instruction data even without the model', () => {
  const d = [{ id: 'ft', text: 'Fine tuning' }, { id: 'lora', text: 'LoRA adapters. Train small low-rank matrices on a frozen model.' }, { id: 'rlhf', text: 'RLHF. Reinforcement learning from human feedback.' }, { id: 'inst', text: 'Instruction datasets. Examples to adapt a pretrained model.' }, { id: 'lb', text: 'Load balancing' }];
  const ids = S.rank('fine tuning', d).map((x) => x.id); assert.deepEqual(ids.sort(), ['ft', 'inst', 'lora', 'rlhf']);
});
