// Study guide: every topic has a start, all references resolve, tracks become valid courses, Udemy links follow the company site.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const req = createRequire(import.meta.url), G = req('../app/lg-guide-core.js'), M = req('../app/lg-mission-core.js');
const rd = (f) => JSON.parse(readFileSync(new URL('../app/' + f, import.meta.url), 'utf8'));
const g = rd('study-guide.json'), seed = rd('brain-seed.json').topics;

test('every curriculum topic has prerequisites in words and a real place to start', () => {
  for (const id of Object.keys(seed)) { const e = G.entry(g, id); assert.ok(e && e.know && e.start, id); }
});
test('every reference resolves and every link is https', () => {
  for (const [id, t] of Object.entries(g.topics)) { for (const r of [t.start, ...t.more]) assert.ok(g.items[r], `${id}: ${r}`); for (const u of t.udemy) assert.ok(g.udemy[u], `${id}: ${u}`); }
  for (const i of Object.values(g.items)) assert.match(i.url, /^https:\/\//);
});
test('tracks become courses with unique lesson keys', () => {
  for (const t of g.tracks) {
    assert.ok(g.udemy[t.udemy]); const c = G.course(g, t.id, 'now'), v = c.modules.flatMap((m) => m.videos);
    assert.ok(v.length >= 8 && v.every((x) => x.title && x.url && x.min > 0)); assert.equal(new Set(v.map((x) => x.key)).size, v.length);
  }
  assert.equal(G.course(g, 'nope', 'now'), null);
});
test('Atlas ids find the same guide; unknown and inherited names do not', () => {
  assert.deepEqual(G.entry(g, undefined, 'k-topic-lora'), G.entry(g, 'lora'));
  assert.equal(G.entry(g, 'nope'), null); assert.equal(G.entry(g, 'constructor'), null); assert.equal(G.entry(null, 'lora'), null);
});
test('Udemy host accepts a company site or pasted link and nothing else', () => {
  assert.equal(G.host('https://acme.udemy.com/course/x/?a=1'), 'acme.udemy.com'); assert.equal(G.host('udemy.com'), 'www.udemy.com');
  for (const bad of ['evil.com', 'udemy.com.evil.com', 'a.b.udemy.com', '']) assert.equal(G.host(bad), '');
  assert.equal(G.udemyUrl('langchain', 'acme.udemy.com'), 'https://acme.udemy.com/course/langchain/'); assert.equal(G.udemyUrl('langchain', 'evil.com'), 'https://www.udemy.com/course/langchain/');
});
test('Mission plays the guide pick first and never embeds a video that blocks it', () => {
  const l = M.lessons({ id: 'lora', resources: [{ url: 'https://arxiv.org/abs/2106.09685', label: 'paper' }] }, [], G.links(g, 'lora'));
  assert.equal(l[0].url, G.entry(g, 'lora').start.url); assert.ok(l[0].embed); assert.equal(l.at(-1).label, 'paper');
  assert.equal(M.lessons({ id: 'x' }, [], G.links(g, 'scaling-laws'))[0].embed, '');
});
