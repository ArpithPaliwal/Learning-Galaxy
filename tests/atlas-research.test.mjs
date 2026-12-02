// The research job can only append vetted links; the model never writes documents directly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { applyResearch, pickItems, MAX_NEW } from '../scripts/atlas-attach.mjs';
const K = createRequire(import.meta.url)('../app/lg-knowledge-core.js');

const doc = () => ({ title: 'Transformers', type: 'topic', notes: 'my notes', links: [{ label: 'mine', url: 'https://www.youtube.com/watch?v=aircAruvnKk' }], rels: [{ to: 'k-2', label: 'depends on' }], parent: 'k-1', meta: { status: 'active', progress: 40, tags: ['llm'], pinned: true } });

test('attach: appends vetted links only, keeps everything else byte-for-byte, marks provenance and the research time', () => {
  const d = doc(), before = JSON.stringify(d);
  const out = applyResearch(d, [
    { url: 'https://www.youtube.com/watch?v=aircAruvnKk&utm_source=x', label: 'dup of mine' },       // duplicate (tracking params ignored)
    { url: 'https://youtu.be/wjZofJX0v4M', label: ' Transformers explained — 3Blue1Brown ', why: 'Visual intro to attention' },
    { url: 'javascript:alert(1)', label: 'bad' }, { url: 'http://localhost:8080/x', label: 'local' }, { url: 'not a url' }, null,
    { url: 'https://arxiv.org/abs/1706.03762', label: 'Attention Is All You Need — arXiv' },
    { url: 'https://jalammar.github.io/illustrated-transformer/', label: 'The Illustrated Transformer' },
    { url: 'https://example.org/a', label: 'a' }, { url: 'https://example.org/b', label: 'b' },
  ], 12345);
  assert.equal(JSON.stringify(d), before, 'input is not mutated');
  assert.deepEqual(out.doc.links[0], d.links[0]); assert.equal(out.added.length, MAX_NEW); assert.equal(out.doc.links.length, 1 + MAX_NEW);
  assert.ok(out.added.every((l) => l.src === 'claude' && /^https?:\/\//.test(l.url))); assert.equal(out.added[0].label, 'Transformers explained — 3Blue1Brown');
  assert.equal(out.doc.notes, 'my notes'); assert.deepEqual(out.doc.rels, d.rels); assert.equal(out.doc.parent, 'k-1'); assert.equal(out.doc.title, 'Transformers');
  assert.deepEqual({ ...out.doc.meta, researched: 0 }, { ...d.meta, researched: 0 }); assert.equal(out.doc.meta.researched, 12345);
  const why = out.skipped.map((s) => s.why); assert.ok(why.includes('already attached') && why.includes('not a public http(s) link') && why.includes('limit'));
  const again = applyResearch(out.doc, out.added); assert.equal(again.added.length, 0, 'idempotent: running again adds nothing');
});

test('the app keeps the provenance of researched links (src + why) through normalize', () => {
  const x = K.normalize({ ...doc(), links: [{ label: 'a', url: 'https://x.org/a', src: 'claude', why: 'good' }, { label: 'b', url: 'https://x.org/b', src: 'evil', why: '' }] }, 'k-t');
  assert.deepEqual(x.links[0], { label: 'a', url: 'https://x.org/a', src: 'claude', why: 'good' }); assert.deepEqual(x.links[1], { label: 'b', url: 'https://x.org/b' });
  assert.equal(K.normalize({ ...doc(), meta: { researched: 99 } }, 'k-t').meta.researched, 99);
});

test('pick: least-linked first, recently researched / inbox / resource items skipped, a scope id returns just that item', () => {
  const now = Date.UTC(2026, 11, 2); const D = (title, extra = {}) => ({ title, type: 'topic', notes: '', links: [], meta: { tags: [] }, ...extra });
  const docs = { a: D('A', { links: [{ url: 'https://x.org' }] }), b: D('B'), c: D('C', { meta: { researched: now - 2 * 864e5 } }), d: D('D', { meta: { inbox: true } }), e: D('E', { type: 'resource' }), f: D('F', { meta: { researched: now - 30 * 864e5, pinned: true } }) };
  assert.deepEqual(pickItems(docs, { now }).map((x) => x.id), ['f', 'b', 'a']);
  assert.deepEqual(pickItems(docs, { now, limit: 1 }).map((x) => x.id), ['f']); assert.deepEqual(pickItems(docs, { now, scope: 'c' }).map((x) => x.id), ['c']);
});

test('workflow + job prompt: weekly and on demand, only the safe helper is allowed, no direct db writes, URLs must be verified', () => {
  const y = readFileSync('.github/workflows/atlas-research.yml', 'utf8'), j = readFileSync('jobs/atlas-research.md', 'utf8');
  assert.match(y, /workflow_dispatch/); assert.match(y, /cron: '0 3 \* \* 1'/); assert.match(y, /Bash\(node scripts\/atlas-attach\.mjs:\*\)/); assert.ok(!/Bash\(node scripts\/db\.mjs/.test(y), 'no raw db access');
  assert.match(y, /secrets\.CLAUDE_CODE_OAUTH_TOKEN/); assert.ok(!/secret_[A-Za-z0-9]{20,}|sk-ant-/.test(y));
  assert.match(j, /Never invent/); assert.match(j, /untrusted/i); assert.match(j, /atlas-attach\.mjs attach/);
});
