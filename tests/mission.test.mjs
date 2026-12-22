// Mission: route order, next stop, unlocks, lesson material and what a finished recall writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const M = createRequire(import.meta.url)('../app/lg-mission-core.js');
const mk = (o) => new Map(Object.entries(o).map(([id, t]) => [id, { id, title: id, status: 'todo', level: 1, prereqs: [], ...t }]));
const seed = new Map(Object.entries(JSON.parse(readFileSync('app/brain-seed.json', 'utf8')).topics).map(([id, t]) => [id, { ...t, id }]));

test('every route in the real curriculum puts prerequisites first and ends at the destination', () => {
  for (const id of seed.keys()) {
    const ids = M.route(seed, id).map((t) => t.id);
    assert.equal(ids.at(-1), id); assert.equal(new Set(ids).size, ids.length);
    for (const [i, x] of ids.entries()) for (const p of seed.get(x).prereqs || []) assert.ok(ids.indexOf(p) >= 0 && ids.indexOf(p) < i, `${p} before ${x}`);
  }
});

test('route survives cycles, self links, missing and hidden topics', () => {
  const T = mk({ a: { prereqs: ['b', 'gone', 'a'] }, b: { prereqs: ['a', 'h'] }, h: { hidden: true } });
  assert.deepEqual(M.route(T, 'a').map((t) => t.id).sort(), ['a', 'b']); assert.deepEqual(M.route(T, 'nope'), []);
  assert.ok(M.nextStop(M.route(T, 'a')));
});

test('next stop: started first, then first open; never one whose prerequisite is still open', () => {
  const T = mk({ a: {}, b: {}, c: { prereqs: ['a', 'b'], status: 'learning' } });
  assert.equal(M.nextStop(M.route(T, 'c')).id, 'a');
  T.get('b').status = 'learning'; assert.equal(M.nextStop(M.route(T, 'c')).id, 'b');
  for (const t of T.values()) t.status = 'learned'; assert.equal(M.nextStop(M.route(T, 'c')), null);
});

test('unlocks only what becomes fully available; suggestions are open topics', () => {
  const T = mk({ a: {}, b: { prereqs: ['a'] }, c: { prereqs: ['a', 'd'] }, d: {} });
  assert.deepEqual(M.unlocks(T, 'a').map((t) => t.id), ['b']);
  const s = M.suggest(seed); assert.equal(s.length, 4); assert.ok(s.every((x) => x.left >= 4 && x.left <= 20));
});

test('lessons: topic resources + Atlas links, playable first, no repeats, only YouTube is embedded', () => {
  const l = M.lessons({ id: 't', resources: [{ label: 'Book', url: 'https://a.test/b' }, { label: 'dup', url: 'https://youtu.be/V_xro1bcAuA' }, { url: 'javascript:alert(1)' }] },
    [{ topicRef: 't', links: [{ label: 'V', url: 'https://youtu.be/V_xro1bcAuA' }] }, { topicRef: 'x', links: [{ url: 'https://no.test' }] }]);
  assert.deepEqual(l.map((x) => x.label), ['V', 'Book']); assert.match(l[0].embed, /embed\/V_xro1bcAuA/);
  assert.match(M.embed('https://www.youtube.com/playlist?list=PLqnslRFeH2UrcDBWF5mfPGpqQDSta6VK4'), /videoseries\?list=PL/);
  assert.equal(M.embed('https://notyoutube.com/watch?v=V_xro1bcAuA'), ''); assert.equal(M.embed('https://www.youtube.com/@chan'), '');
});

test('finish: got = learned, due tomorrow, answer kept as one flashcard; shaky and no stay open', () => {
  const t = { id: 't', title: 'T', status: 'todo', cards: [{ q: 'mine', a: '1' }], srs: { interval: 5, ease: 2 } };
  const g = M.finish(t, 'got', ' my answer ', '2026-12-31');
  assert.equal(g.status, 'learned'); assert.equal(g.srs.due, '2027-01-01'); assert.equal(g.srs.interval, 5); assert.equal(g.cards.length, 2);
  assert.equal(M.finish({ ...t, ...g }, 'got', 'again', '2027-01-02').cards.length, 2);
  assert.equal(M.finish(t, 'shaky', 'x', '2026-12-31').status, 'learning');
  const n = M.finish(t, 'no', 'wrong', '2026-12-31'); assert.equal(n.cards, undefined); assert.equal(n.srs, undefined);
});

test('eta stays silent until there is a real pace', () => {
  const p = (d) => ({ status: 'learned', log: [{ a: 'mission-got', d }] }), o = { status: 'todo' };
  assert.equal(M.eta([p('2026-12-20'), o], '2026-12-22'), null); assert.equal(M.eta([p('2026-11-01'), p('2026-12-20'), o], '2026-12-22'), null);
  assert.deepEqual(M.eta([p('2026-12-20'), p('2026-12-21'), o, o], '2026-12-22'), { perWeek: 1, weeks: 2 });
});
