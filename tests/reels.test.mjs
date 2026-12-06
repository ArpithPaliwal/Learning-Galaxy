// Reels research format, share-in, the knowledge-graph course, and courses → Atlas.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const req = createRequire(import.meta.url);
const K = req('../app/lg-knowledge-core.js');
const R = req('../app/lg-reels-core.js');

let n = 0; const rnd = () => ((++n * 0.123456789) % 1);
const mk = (title, extra = {}) => K.makeItem({ title, ...extra }, { rnd, now: 1000 });

const GOOD = JSON.stringify({ title: 'RAG in 60 seconds', summary: 'Retrieval-augmented generation grounds an LLM in your documents.', said: ['Chunk your docs', 'Embed them'], takeaways: ['Retrieve first', 'Then generate'], next_steps: ['Build a tiny RAG'], prerequisites: ['Embeddings'], resources: [{ label: 'Paper', url: 'https://arxiv.org/abs/2005.11401', why: 'Original' }, { label: 'bad', url: 'not a url' }], category: 'AI', subcategory: 'Agents · RAG · prompting', level: 'Intermediate', kind: 'tutorial', hashtags: ['#RAG', 'agents', 'x', 'LLM apps'], confidence: 'medium', access_note: 'No transcript supplied.' });

test('research prompt carries the editable instructions, the reel context and the answer format', () => {
  const m = R.researchMessages({ reel: { url: 'https://www.instagram.com/reel/AbC123/', caption: 'use RAG', notes: 'explain simply' }, instructions: 'MY OWN PREFILL' });
  const u = m.find((x) => x.role === 'user').content;
  assert.match(u, /MY OWN PREFILL/); assert.doesNotMatch(u, /Never claim you watched/); // the user's text replaces the default
  assert.match(u, /use RAG/); assert.match(u, /explain simply/); assert.match(u, /"hashtags"/); assert.match(u, /LLMs & transformers/);
  assert.match(R.researchMessages({ reel: { url: 'https://www.instagram.com/reel/x/' } })[1].content, /No caption or transcript was supplied/);
});

test('parseResearch accepts fenced JSON and normalises category, level, kind, hashtags and links', () => {
  const p = R.parseResearch('Here you go:\n```json\n' + GOOD + '\n```');
  assert.equal(p.ok, true, p.problems.join()); const r = p.result;
  assert.equal(r.category, 'c-ai'); assert.equal(r.subcategory, 'agents'); assert.equal(r.level, 'intermediate'); assert.equal(r.kind, 'Tutorial');
  assert.deepEqual(r.hashtags, ['rag', 'agents', 'llm-apps']); // '#RAG' cleaned, 'x' too short
  assert.equal(r.resources.length, 1); assert.equal(r.resources[0].url, 'https://arxiv.org/abs/2005.11401');
  assert.equal(r.confidence, 'medium');
});
test('parseResearch survives trailing commas, rejects non-JSON, and guesses the category when the model invents one', () => {
  assert.equal(R.parseResearch('{"summary":"ok","takeaways":["a",],}').ok, true);
  const bad = R.parseResearch('sorry I cannot'); assert.equal(bad.ok, false); assert.equal(bad.result, null);
  const g = R.parseResearch(JSON.stringify({ summary: 'How Kubernetes pods and docker containers work', takeaways: ['x'], category: 'Wizardry' }));
  assert.equal(g.ok, true); assert.equal(g.result.category, 'c-cloud'); assert.ok(g.problems.some((x) => /guessed/.test(x)));
  assert.equal(R.parseResearch(JSON.stringify({ title: 'x' })).ok, false); // nothing useful
});

test('toAtlasPlan: stable id, Reels area, domain, tags, links, prerequisite links onto existing items; idempotent', () => {
  const emb = mk('Embeddings', { type: 'topic' }); const items = [emb];
  const reel = { id: 'ig-rag-1', url: 'https://www.instagram.com/reel/AbC123/', title: 'RAG' };
  const result = { ...R.parseResearch(GOOD).result, engine: 'app' };
  const plan = R.toAtlasPlan(reel, result, items, { now: 5 });
  assert.equal(plan.id, 'k-reel-ig-rag-1'); assert.equal(plan.exists, false);
  assert.deepEqual(plan.create.map((i) => i.id), ['k-reels', 'k-reel-ig-rag-1']);
  const item = plan.create[1];
  assert.equal(item.parent, 'k-reels'); assert.equal(item.meta.domain, 'agents'); assert.ok(item.meta.tags.includes('instagram') && item.meta.tags.includes('rag') && item.meta.tags.includes('intermediate'));
  assert.equal(item.links[0].url, reel.url); assert.equal(item.links[0].label, 'Original Reel'); assert.equal(item.links.length, 2);
  assert.match(item.notes, /WHAT THE REEL SAID/); assert.match(item.notes, /not from watching the video/);
  assert.deepEqual(plan.matched, ['Embeddings']); assert.deepEqual(plan.patch, [{ id: emb.id, rels: [{ to: plan.id, label: 'prerequisite for' }] }]);
  assert.equal(emb.rels.length, 0, 'input not mutated');
  // second time round: nothing to create, nothing to duplicate
  const again = R.toAtlasPlan(reel, result, [emb, ...plan.create], { now: 6 });
  assert.equal(again.exists, true); assert.equal(again.create.length, 0);
  // user edits (category/hashtags/excluded links) win
  const ed = R.toAtlasPlan(reel, result, [], { edits: { subcategory: 'llm', hashtags: ['finetuning'], resources: [{ label: 'Paper', url: 'https://arxiv.org/abs/2005.11401', keep: false }] } });
  assert.equal(ed.create[1].meta.domain, 'llm'); assert.ok(ed.create[1].meta.tags.includes('finetuning')); assert.equal(ed.create[1].links.length, 1);
});

test('shareToReel pulls the reel out of what the Android share sheet sends', () => {
  const s = R.shareToReel({ title: 'Instagram', text: 'Check this out https://www.instagram.com/reel/DEf456_x/?igsh=abc123 amazing RAG tutorial', url: '' });
  assert.equal(s.url, 'https://www.instagram.com/reel/DEf456_x'.replace(/$/, '')); assert.equal(s.code, 'DEf456_x'); assert.match(s.title, /amazing RAG tutorial|Check this out/);
  assert.equal(R.shareToReel({ url: 'https://m.instagram.com/reels/Zzz999/' }).url, 'https://www.instagram.com/reel/Zzz999');
  assert.doesNotMatch(s.title + s.caption, /igsh|instagram\.com|\?/);
  assert.equal(R.shareToReel({ url: 'https://example.com/a' }), null); assert.equal(R.shareToReel({}), null);
  assert.equal(R.shareToReel({ url: 'https://www.instagram.com/someuser/reel/Q1/' }).code, 'Q1');
});

function graph() {
  const area = mk('AI', { type: 'area' });
  const py = mk('Python basics', { parent: area.id, meta: { tags: ['basics'] } });
  const nn = mk('Neural networks intro', { parent: area.id });
  const tr = mk('Transformers', { parent: area.id });
  const ft = mk('Fine tuning LoRA', { parent: area.id });
  const rag = mk('RAG pipelines', { parent: area.id, meta: { tags: ['instagram'] } });
  const agent = mk('Agent loops', { parent: area.id, meta: { tags: ['instagram', 'agentic'] } });
  const rel = (a, b, label = 'prerequisite for') => { a.rels.push({ to: b.id, label }); };
  rel(py, nn); rel(nn, tr); rel(tr, ft); rel(tr, rag); rel(rag, agent);
  return { items: [area, agent, ft, rag, tr, nn, py], ids: { py, nn, tr, ft, rag, agent } };
}
test('course: prerequisites always come first, independent of input order; areas are not lessons', () => {
  const { items, ids } = graph(); const c = R.buildCourse(items);
  const pos = (it) => c.lessons.findIndex((l) => l.id === it.id);
  assert.equal(c.lessons.length, 6); assert.ok(!c.lessons.some((l) => l.title === 'AI'));
  for (const [a, b] of [['py', 'nn'], ['nn', 'tr'], ['tr', 'ft'], ['tr', 'rag'], ['rag', 'agent']]) assert.ok(pos(ids[a]) < pos(ids[b]), a + ' before ' + b);
  assert.deepEqual(c.lessons.map((l) => l.step), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(R.buildCourse(items.slice().reverse()).lessons.map((l) => l.id), c.lessons.map((l) => l.id), 'stable order');
});
test('course: levels (tags, words, depth) guide the order and appear as hashtags; "from" hashtags show the source', () => {
  const { items, ids } = graph(); const c = R.buildCourse(items); const by = (it) => c.lessons.find((l) => l.id === it.id);
  assert.equal(by(ids.py).level, 'basics'); assert.equal(by(ids.nn).level, 'basics'); // "intro" word
  assert.equal(by(ids.ft).level, 'advanced'); // "LoRA/fine tuning" is handled by the depth fallback or the words
  assert.ok(by(ids.rag).tags.includes('instagram') && by(ids.rag).from.includes('instagram'));
  assert.ok(by(ids.agent).tags.includes('agentic') && by(ids.agent).tags.includes('ai'));
});
test('course: hashtag filter = OR inside a group, AND across groups; needs show whether the prerequisite is in the filtered course', () => {
  const { items, ids } = graph();
  const ig = R.buildCourse(items, { tags: ['#instagram'] }); assert.deepEqual(ig.lessons.map((l) => l.title), ['RAG pipelines', 'Agent loops']);
  assert.deepEqual(ig.lessons.map((l) => l.step), [1, 2]);
  assert.equal(ig.lessons[0].needs[0].title, 'Transformers'); assert.equal(ig.lessons[0].needs[0].inCourse, false); assert.equal(ig.lessons[1].needs[0].inCourse, true);
  const both = R.buildCourse(items, { tags: ['instagram', 'basics'] }); assert.equal(both.lessons.length, 0); // AND across groups (from × level)
  const lv = R.buildCourse(items, { tags: ['basics', 'advanced'] }); assert.ok(lv.lessons.length >= 3); // OR inside one group
  assert.ok(R.buildCourse(items).tags.some((t) => t.tag === 'instagram' && t.group === 'from' && t.count === 2));
  assert.ok(R.buildCourse(items).tags.some((t) => t.tag === 'basics' && t.group === 'level'));
});
test('course follows the graph: a new item or link changes the course, and a cycle does not hang it', () => {
  const { items, ids } = graph(); const before = R.buildCourse(items).lessons.length;
  const nw = mk('Vector databases', { parent: items[0].id }); ids.rag.rels.push({ to: nw.id, label: 'requires' }); // rag requires vectordb
  const c = R.buildCourse([...items, nw]); assert.equal(c.lessons.length, before + 1);
  assert.ok(c.lessons.findIndex((l) => l.id === nw.id) < c.lessons.findIndex((l) => l.id === ids.rag.id));
  ids.py.rels.push({ to: ids.agent.id, label: 'prerequisite for' }); ids.agent.rels.push({ to: ids.py.id, label: 'prerequisite for' }); // cycle
  const cy = R.buildCourse([...items, nw]); assert.equal(cy.lessons.length, before + 1); assert.ok(cy.cycles >= 1);
  assert.match(R.courseMarkdown(c), /^# My course/);
});

test('fromCourses: area + module chain, idempotent, append-only', () => {
  const courses = { c1: { title: 'Learn RAG', goal: 'Build RAG', modules: [{ id: 'm1', t: 'Embeddings', videos: [{ url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa', title: 'Intro', done: true }] }, { id: 'm2', t: 'Retrieval', videos: [] }] }, c2: { ask: 'LoRA fine tuning', modules: [] }, bad: { } };
  const p = R.fromCourses(courses, []);
  assert.deepEqual(p.create.map((i) => i.id), ['k-courses', 'k-course-c1', 'k-cmod-c1-m1', 'k-cmod-c1-m2', 'k-course-c2']);
  const m1 = p.create[2]; assert.equal(m1.parent, 'k-course-c1'); assert.deepEqual(m1.rels, [{ to: 'k-cmod-c1-m2', label: 'prerequisite for' }]); assert.equal(m1.meta.progress, 100); assert.equal(m1.meta.status, 'done'); assert.equal(m1.links.length, 1);
  assert.equal(p.create[0].type, 'area'); assert.ok(p.create.every((i) => i.meta.tags.includes('course')));
  // once added, running again creates nothing; a new video is appended, nothing removed
  const have = p.create; assert.deepEqual(R.fromCourses(courses, have), { create: [], patch: [] });
  courses.c1.modules[1].videos.push({ id: 'bbbbbbbbbbb', title: 'Search' });
  const p2 = R.fromCourses(courses, have); assert.equal(p2.create.length, 0); assert.equal(p2.patch.length, 1); assert.equal(p2.patch[0].id, 'k-cmod-c1-m2'); assert.equal(p2.patch[0].links[0].url, 'https://www.youtube.com/watch?v=bbbbbbbbbbb');
  // those lessons are then ordered by the course builder
  const c = R.buildCourse(have); assert.deepEqual(c.lessons.map((l) => l.title), ['Embeddings', 'Retrieval']); assert.ok(c.lessons[0].from.includes('course'));
});

test('course levels come from each lesson (words, then depth in the chain), not from the course title', () => {
  const p = R.fromCourses({ c1: { title: 'LLM from scratch advanced', modules: [{ id: 'a', t: 'Tokens' }, { id: 'b', t: 'Attention' }, { id: 'c', t: 'Serving at scale' }] } }, []);
  const c = R.buildCourse(p.create); assert.deepEqual(c.lessons.map((l) => l.level), ['basics', 'intermediate', 'advanced']);
});

test('classifyPaste finds an Instagram or YouTube link inside anything pasted, and says when it is just the link', () => {
  const ig = R.classifyPaste('look at this https://www.instagram.com/reel/DEf456_x/?igsh=abc great RAG tips');
  assert.equal(ig.kind, 'instagram'); assert.equal(ig.url, 'https://www.instagram.com/reel/DEf456_x'); assert.equal(ig.id, 'DEf456_x'); assert.equal(ig.pure, true);
  const yt = R.classifyPaste('https://youtu.be/zduSFxRajkE?si=xyz'); assert.deepEqual([yt.kind, yt.id, yt.url, yt.pure], ['youtube', 'zduSFxRajkE', 'https://www.youtube.com/watch?v=zduSFxRajkE', true]);
  const pl = R.classifyPaste('https://www.youtube.com/playlist?list=PLZHQObOWTQDNU6R1_67000Dx_ZCJB-3pi'); assert.deepEqual([pl.kind, pl.url], ['playlist', 'https://www.youtube.com/playlist?list=PLZHQObOWTQDNU6R1_67000Dx_ZCJB-3pi']);
  assert.equal(R.classifyPaste('https://www.youtube.com/watch?v=aircAruvnKk&list=PLZHQObOWTQDNU6R1_67000Dx_ZCJB-3pi').kind, 'youtube', 'a video inside a playlist is the video');
  assert.equal(R.classifyPaste('a long note ' + 'word '.repeat(80) + 'https://youtu.be/zduSFxRajkE').pure, false, 'a note that merely contains a link is not taken over');
  assert.equal(R.classifyPaste('https://example.com/a'), null); assert.equal(R.classifyPaste('hello'), null); assert.equal(R.classifyPaste(''), null);
});
test('toVideoPlan: one item under "Saved videos", stable id, no duplicates, notices a video already attached elsewhere', () => {
  const p = R.classifyPaste('https://youtu.be/zduSFxRajkE');
  const a = R.toVideoPlan(p, { title: "Let's build the GPT Tokenizer", author: 'Andrej Karpathy' }, [], { now: 5 });
  assert.deepEqual(a.create.map((i) => i.id), ['k-videos', 'k-yt-zduSFxRajkE']); const it = a.create[1];
  assert.equal(it.type, 'resource'); assert.equal(it.parent, 'k-videos'); assert.equal(it.links[0].url, 'https://www.youtube.com/watch?v=zduSFxRajkE'); assert.ok(it.meta.tags.includes('youtube')); assert.match(it.notes, /Andrej Karpathy/);
  const again = R.toVideoPlan(p, {}, a.create); assert.equal(again.exists, true); assert.equal(again.create.length, 0);
  const elsewhere = mk('Tokenization', { links: [{ label: 'x', url: 'https://www.youtube.com/watch?v=zduSFxRajkE&t=3' }] });
  const dup = R.toVideoPlan(p, {}, [elsewhere]); assert.equal(dup.exists, true); assert.equal(dup.id, elsewhere.id); assert.equal(dup.existingTitle, 'Tokenization');
  assert.equal(R.toVideoPlan(R.classifyPaste('https://www.youtube.com/playlist?list=PLZHQObOWTQDNU6R1_67000Dx_ZCJB-3pi'), { title: 'Neural networks' }, []).create[1].id, 'k-ytpl-PLZHQObOWTQDNU6R1_67000Dx_ZCJB-3pi');
  assert.equal(R.toVideoPlan(p, {}, []).create[1].title, 'YouTube video', 'no title from YouTube -> a plain name, not an empty one');
  assert.ok(R.SOURCE_TAGS.includes('youtube'));
});

test('the prompt shows the AI what the knowledge base holds and lets it propose a new subcategory or category only when nothing fits', () => {
  const a = mk('Attention', { meta: { domain: 'llm' } }), l = mk('LoRA', { meta: { domain: 'llm' } }), s = mk('Sharding', { meta: { domain: 'sd-data' } });
  const ctx = R.kbContext([a, l, s], null); assert.match(ctx, /KNOWLEDGE BASE TODAY \(3 items/); assert.match(ctx, /LLMs & transformers \(2: Attention, LoRA\)/); assert.match(ctx, /Databases & storage \(1: Sharding\)/); assert.ok(ctx.length <= 1500);
  assert.ok(R.kbContext(Array.from({ length: 300 }, (_, i) => mk('Topic number ' + i, { meta: { domain: 'llm' } })), null).length <= 1500, 'always short');
  const u = R.researchMessages({ reel: { url: 'https://www.instagram.com/reel/a/' }, items: [a, l, s] }).find((x) => x.role === 'user').content;
  assert.match(u, /YOUR KNOWLEDGE BASE TODAY/); assert.match(u, /"new_subcategory"/); assert.match(u, /ALWAYS fill "category" and "subcategory"/); assert.match(R.formatText(null, [a]), /KNOWLEDGE BASE TODAY/);
});
test('parseResearch reads a proposed new subcategory/category, ignores one that already exists, and does not call it a guess', () => {
  const base = { title: 'Quantum RAG', summary: 'x', takeaways: ['y'], category: 'AI', subcategory: 'LLMs & transformers' };
  const p = R.parseResearch({ ...base, new_subcategory: { name: 'Quantum ML', under: 'ai', keywords: ['Quantum', 'qubit', '!'] } }); const r = p.result;
  assert.deepEqual(r.newSub, { name: 'Quantum ML', under: 'AI', keywords: ['quantum', 'qubit'] }); assert.equal(r.newCategory, null); assert.equal(r.category, 'c-ai');
  const nc = R.parseResearch({ ...base, category: 'Wizardry', subcategory: '', new_category: { name: 'Robotics', keywords: ['robot'] }, new_subcategory: { name: 'Manipulation', under: 'Robotics' } });
  assert.equal(nc.result.newCategory.name, 'Robotics'); assert.equal(nc.result.newSub.under, 'Robotics'); assert.ok(!nc.problems.some((x) => /guessed/.test(x)));
  const dup = R.parseResearch({ ...base, new_subcategory: { name: 'Deep learning', under: 'AI' } }).result; assert.equal(dup.newSub, null); assert.equal(dup.subcategory, 'dl', 'already exists -> use it');
  assert.equal(R.parseResearch({ ...base, new_category: 'x' }).result.newCategory, null, 'too short a name is not a category');
  assert.equal(R.parseResearch({ ...base, new_category: 'Robotics' }).result.newCategory.name, 'Robotics', 'a bare string is accepted');
});
test('applyNewTaxonomy adds the subcategory/category once, with unique ids and an unused colour, without touching the input', () => {
  const tax = K.taxonomy(null), before = JSON.stringify(tax.cats);
  const t1 = R.applyNewTaxonomy({ category: 'c-ai', newSub: { name: 'Quantum ML', under: 'AI', keywords: ['quantum'] } }, tax);
  assert.equal(t1.changed, true); assert.equal(JSON.stringify(tax.cats), before); assert.equal(t1.category, 'c-ai'); assert.equal(t1.subcategory, 'quantum-ml'); assert.deepEqual(t1.created, { sub: 'Quantum ML' });
  assert.deepEqual(t1.cats.find((c) => c.id === 'c-ai').subs.at(-1), { id: 'quantum-ml', name: 'Quantum ML', keywords: ['quantum'] });
  const tax2 = K.taxonomy({ cats: t1.cats }); assert.equal(R.applyNewTaxonomy({ category: 'c-ai', newSub: { name: 'quantum ml', under: 'AI' } }, tax2).changed, false, 'second time: nothing new');
  const t2 = R.applyNewTaxonomy({ category: 'c-other', newCategory: { name: 'Robotics', keywords: ['robot'] }, newSub: { name: 'Manipulation', under: 'Robotics' } }, tax);
  assert.deepEqual(t2.created, { cat: 'Robotics', sub: 'Manipulation' }); const rc = t2.cats.find((c) => c.name === 'Robotics'); assert.equal(rc.id, 'c-robotics'); assert.ok(!tax.cats.some((c) => c.color.toUpperCase() === rc.color.toUpperCase()), 'a colour no category has yet'); assert.ok(['#B48CFF', '#FF7AC8'].includes(rc.color.toUpperCase()), 'furthest in hue from blue/red/teal/sky/lime/yellow: purple or pink, got ' + rc.color); assert.equal(t2.category, 'c-robotics'); assert.equal(t2.subcategory, 'manipulation');
  const only = R.applyNewTaxonomy({ category: 'c-ai', newCategory: { name: 'Robotics' } }, tax); assert.equal(only.forceCategory, true); assert.equal(only.subcategory, '');
  const clash = R.applyNewTaxonomy({ category: 'c-ai', newSub: { name: 'Ai', under: 'Career' } }, tax); assert.notEqual(clash.subcategory, 'ai', 'never reuses an existing id');
  // a stored taxonomy built from the result is accepted by the real taxonomy loader and the items classify into it
  const real = K.taxonomy({ cats: t2.cats }); const it = K.makeItem({ title: 'Arm grasping', meta: { domain: t2.subcategory } }, { now: 1 }); assert.equal(K.classify([it], it, real).subName, 'Manipulation'); assert.equal(K.classify([it], it, real).catName, 'Robotics');
  const kw = K.makeItem({ title: 'quantum circuits for ML' }, { now: 1 }); assert.equal(K.classify([kw], kw, K.taxonomy({ cats: t1.cats })).subName, 'Quantum ML', 'the keywords catch later items by themselves');
});
test('blankResult: an editable starting point when the AI cannot identify a link; a manual result is labelled as written by hand', () => {
  const b = R.blankResult({ title: 'Docker networking tricks', caption: 'bridge vs host network in docker', resources: [{ label: 'Docs', url: 'https://docs.docker.com/network/' }, { label: 'bad', url: 'nope' }] }, null);
  assert.equal(b.engine, 'manual'); assert.equal(b.category, 'c-cloud'); assert.equal(b.subcategory, 'containers'); assert.equal(b.resources.length, 1); assert.equal(b.summary, 'bridge vs host network in docker');
  const plan = R.toAtlasPlan({ id: 'ig-x', url: 'https://www.instagram.com/reel/x/' }, { ...b, takeaways: ['host mode skips NAT'] }, []); assert.match(plan.create[1].notes, /written by hand/); assert.doesNotMatch(plan.create[1].notes, /AI model/); assert.equal(plan.create[1].meta.domain, 'containers');
  assert.equal(R.toAtlasPlan({ id: 'ig-y', url: 'https://www.instagram.com/reel/y/' }, { ...b, subcategory: '', category: 'c-robotics', forceCategory: true }, []).create[1].meta.domain, 'c-robotics');
});
