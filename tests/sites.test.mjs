// Saved websites: pure core (URLs, page reading, description, Atlas plan), safe fetching (SSRF), and the headless tools.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fetchPage, isPrivateAddress } from '../scripts/lib/site-fetch.mjs';
import { makeTools } from '../scripts/galaxy-tools.mjs';
import { contentHash } from '../scripts/lib/notion-mirror.mjs';
const require = createRequire(import.meta.url);
const S = require('../app/lg-sites-core.js'), K = require('../app/lg-knowledge-core.js'), AC = require('../app/lg-agent-core.js');

const HTML = `<!doctype html><html lang="en"><head><title>Transformers &amp; Attention | Example Labs</title>
<meta name="description" content="A friendly walk-through of the Transformer architecture, self-attention and how LLMs are trained."><meta property="og:site_name" content="Example Labs">
<meta property="og:image" content="/img/cover.png"><meta name="keywords" content="transformers, attention, llm"><link rel="icon" href="/fav.png"><link rel="canonical" href="https://example.com/blog/transformers">
<script>var secret = "TRACKING"</script><style>.x{color:red}</style></head><body><nav>Home Docs Pricing Login</nav>
<article><h1>Transformers explained</h1><p>The Transformer is a neural network architecture built around self-attention, which lets every token look at every other token in the sequence.</p>
<h2>Positional encodings</h2><p>Because attention has no notion of order, sinusoidal positional encodings inject where each token sits in the sequence. This is essential for language.</p>
<p>Training uses large corpora and next-token prediction with cross-entropy loss over billions of tokens, plus quirkword-zanzibar.</p></article><footer>© Example Labs</footer></body></html>`;
const U = 'https://example.com/blog/transformers';

test('urls: normalised, tracking dropped, private/odd hosts refused, same page = same id', () => {
  assert.equal(S.normalizeUrl('https://www.example.com/a/?utm_source=x&b=1#frag'), 'https://www.example.com/a?b=1');
  assert.equal(S.normalizeUrl('example.com/x'), 'https://example.com/x'); assert.equal(S.normalizeUrl('  <https://example.com/x>. '), 'https://example.com/x');
  for (const bad of ['http://localhost:3000', 'http://127.0.0.1', 'http://192.168.1.5/x', 'http://10.0.0.1', 'http://169.254.169.254/latest', 'http://[::1]/', 'javascript:alert(1)', 'ftp://a.com/x', 'https://user:pw@example.com', 'http://intranet', 'http://2130706433/', 'not a url', '']) assert.equal(S.normalizeUrl(bad), null, bad);
  assert.equal(S.siteId('https://www.example.com/a/?utm_source=1'), S.siteId('http://example.com/a')); assert.notEqual(S.siteId('https://example.com/a'), S.siteId('https://example.com/b'));
  assert.match(S.siteId(U), K.ID_RE);
});

test('paste: a plain web link is recognised; YouTube/Instagram/plain words are not', () => {
  assert.deepEqual(S.classifyPaste('look at https://example.com/post?utm_x=1 please'), { kind: 'site', url: 'https://example.com/post', pure: true });
  assert.equal(S.classifyPaste('https://youtu.be/aircAruvnKk'), null); assert.equal(S.classifyPaste('https://www.instagram.com/reel/abc/'), null); assert.equal(S.classifyPaste('hello world'), null);
  assert.equal(S.classifyPaste('example.com/x').url, 'https://example.com/x'); assert.equal(S.classifyPaste('a long note ' + 'x '.repeat(200) + ' https://example.com/x').pure, false);
  assert.equal(S.classifyPaste('http://localhost:8080/admin'), null);
});

test('reading a page: title, description, site, image, favicon, text without nav/script/footer, headings, keywords', () => {
  const p = S.extractPage(HTML, U);
  assert.equal(p.title, 'Transformers & Attention | Example Labs'); assert.match(p.description, /^A friendly walk-through/); assert.equal(p.siteName, 'Example Labs');
  assert.equal(p.image, 'https://example.com/img/cover.png'); assert.equal(p.favicon, 'https://example.com/fav.png'); assert.equal(p.canonical, U); assert.equal(p.lang, 'en');
  assert.deepEqual(p.keywords, ['transformers', 'attention', 'llm']); assert.deepEqual(p.headings, ['Transformers explained', 'Positional encodings']);
  assert.match(p.text, /self-attention/); assert.match(p.text, /quirkword-zanzibar/); assert.ok(!/TRACKING|Pricing|©|color:red/.test(p.text), 'no script, style, nav or footer'); assert.equal(p.thin, false);
  assert.equal(S.extractPage('<html><body>Just a moment... enable JavaScript and cookies to continue</body></html>', 'https://x.com').thin, true);
  assert.equal(S.extractPage('', 'https://x.com').title, ''); assert.doesNotThrow(() => S.extractPage(null, null));
  assert.equal(S.extractPage('<title>Caf&eacute; &#8212; &#x41;</title><p>' + 'word '.repeat(60) + '</p>', 'https://x.com').title, 'Caf&eacute; — A'.replace('&eacute;', '&eacute;'), 'unknown entities stay as they are, numeric ones decode');
});

test('description: extractive fallback is honest; the AI answer is validated and mapped onto the user categories', () => {
  const p = S.extractPage(HTML, U), fb = S.fallbackResult(p, U);
  assert.match(fb.summary, /Transformer architecture/); assert.equal(fb.engine, 'auto'); assert.equal(fb.category, 'c-ai'); assert.equal(fb.subcategory, 'llm'); assert.match(fb.accessNote, /not by an AI/); assert.ok(fb.hashtags.includes('transformers'));
  const ok = S.parseDescription('```json\n{"title":"T","summary":"S.","key_points":["a","b"],"category":"AI","subcategory":"LLMs & transformers","kind":"article","hashtags":["#AI","LLM","ai"],"confidence":"high",}\n```');
  assert.equal(ok.ok, true); assert.equal(ok.result.category, 'c-ai'); assert.equal(ok.result.subcategory, 'llm'); assert.deepEqual(ok.result.hashtags, ['ai', 'llm']); assert.equal(ok.result.kind, 'Article');
  const guess = S.parseDescription({ title: 'Docker networking', summary: 'Containers and kubernetes pods.', category: 'Nonsense' }); assert.equal(guess.ok, true); assert.match(guess.problems.join(' '), /guessed/); assert.equal(guess.result.category, 'c-cloud');
  assert.equal(S.parseDescription('no json here').ok, false); assert.equal(S.parseDescription('{"title":"x"}').ok, false);
  const m = S.describeMessages({ page: p, url: U, note: 'for my RAG work' }); assert.match(m[1].content, /Page text/); assert.match(m[1].content, /RAG work/); assert.match(m[1].content, /LLMs & transformers \(in AI\)/); assert.match(m[1].content, /never invent/i);
});

test('Atlas plan: one item under "Saved websites", stable id, page text on the link, searchable by word / tag / category / what the page says, never duplicates', () => {
  const p = S.extractPage(HTML, U), r = S.fallbackResult(p, U), plan = S.toAtlasPlan({ url: U, page: p, engine: 'auto' }, r, [], { now: 1000 });
  assert.deepEqual(plan.create.map((i) => i.id), ['k-sites', S.siteId(U)]); const it = plan.create[1];
  assert.equal(it.type, 'resource'); assert.equal(it.parent, 'k-sites'); assert.equal(it.links[0].url, U); assert.equal(it.links[0].tk, 'page'); assert.match(it.links[0].text, /quirkword-zanzibar/); assert.equal(it.meta.domain, 'llm');
  assert.ok(it.meta.tags.includes('website') && it.meta.tags.includes('transformers')); assert.match(it.notes, /TOPIC: AI › LLMs & transformers/); assert.match(it.notes, /described automatically/);
  assert.equal(it.extra.siteUrl, U); assert.equal(K.normalize({ ...it, ...it.extra }, it.id).links[0].tk, 'page', 'tk "page" survives normalize (a sync or edit never drops it)');
  const items = plan.create; items.taxonomy = null;
  assert.equal(S.searchSites(items, 'quirkword-zanzibar').length, 1, 'a word only the page says'); assert.match(S.searchSites(items, 'quirkword-zanzibar')[0].snippet, /^🌐/);
  assert.equal(S.searchSites(items, 'transformers')[0].id, it.id); assert.equal(S.searchSites(items, 'ai').length, 1, 'the category word AI is in the notes'); assert.equal(S.searchSites(items, 'zebra').length, 0);
  assert.equal(S.searchSites(items, '').length, 1); assert.equal(S.isSite(items[0]), false); assert.equal(S.isSite({ ...it, extra: it.extra }), true);
  const again = S.toAtlasPlan({ url: 'http://www.example.com/blog/transformers?utm_source=z', page: p }, r, items, { now: 2000 }); assert.equal(again.exists, true); assert.equal(again.create.length, 0);
  assert.equal(K.search(items, 'quirkword-zanzibar').length, 1, 'plain Atlas search finds it too');
});

test('re-describing replaces only the generated part: MY NOTES, tags the user added and other links survive; the Notion hash ignores page text', () => {
  const p = S.extractPage(HTML, U), r = S.fallbackResult(p, U), site = { url: U, page: p, note: 'for my RAG work' };
  const it = S.toAtlasPlan(site, r, [], { now: 1 }).create[1]; assert.match(it.notes, /MY NOTES —\nfor my RAG work/);
  const mine = { ...it, notes: it.notes + ' and more', meta: { ...it.meta, tags: [...it.meta.tags, 'mytag'] }, links: [...it.links, { label: 'extra', url: 'https://example.org/x' }] };
  const patch = S.toRefreshPatch(mine, site, { ...r, summary: 'A better summary.', keyPoints: ['one'], engine: 'assistant', hashtags: ['rag'] }, {});
  assert.match(patch.notes, /^A better summary\./); assert.match(patch.notes, /described by an assistant/); assert.match(patch.notes, /for my RAG work and more$/); assert.ok(patch.meta.tags.includes('mytag') && patch.meta.tags.includes('rag')); assert.equal(patch.links.length, 2); assert.equal(patch.links[0].tk, 'page');
  const items = [it]; const h1 = contentHash(it, items); const h2 = contentHash({ ...it, links: [{ ...it.links[0], text: 'COMPLETELY DIFFERENT PAGE TEXT', desc: 'x' }] }, items); assert.equal(h1, h2, 'page text/description never reach Notion nor trigger a rewrite');
});

/* ---------------- safe fetching ---------------- */
const res = (body, { status = 200, type = 'text/html; charset=utf-8', headers = {} } = {}) => ({ status, headers: { get: (k) => ({ 'content-type': type, ...headers })[k.toLowerCase()] || null }, body: { getReader() { const b = typeof body === 'string' ? new TextEncoder().encode(body) : body; let done = false; return { read: async () => (done ? { done: true } : ((done = true), { done: false, value: b })), cancel: async () => {} }; } }, text: async () => String(body) });
const pub = async () => [{ address: '93.184.216.34', family: 4 }];

test('fetch: reads a public page; blocks private literals, hosts that resolve to private IPs, redirects into private space, bad schemes', async () => {
  const seen = []; const f = async (u, o) => { seen.push({ u, o }); return res(HTML); };
  const ok = await fetchPage(U, { fetchImpl: f, lookup: pub }); assert.equal(ok.ok, true); assert.equal(ok.page.title, 'Transformers & Attention | Example Labs'); assert.equal(seen[0].o.redirect, 'manual'); assert.ok(!('cookie' in seen[0].o.headers) && !('authorization' in seen[0].o.headers));
  assert.equal((await fetchPage('http://127.0.0.1/', { fetchImpl: f, lookup: pub })).code, 'bad_url'); assert.equal((await fetchPage('file:///etc/passwd', { fetchImpl: f, lookup: pub })).code, 'bad_url');
  const priv = await fetchPage('https://evil.example.com/', { fetchImpl: f, lookup: async () => [{ address: '10.0.0.5' }] }); assert.equal(priv.code, 'blocked');
  const mixed = await fetchPage('https://evil.example.com/', { fetchImpl: f, lookup: async () => [{ address: '93.184.216.34' }, { address: '::1' }] }); assert.equal(mixed.code, 'blocked', 'every resolved address must be public');
  let calls = 0; const redir = async () => { calls++; return calls === 1 ? res('', { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data' } }) : res(HTML); };
  assert.equal((await fetchPage(U, { fetchImpl: redir, lookup: pub })).code, 'blocked'); assert.equal(calls, 1, 'the private target is never contacted');
  const loop = async () => res('', { status: 301, headers: { location: 'https://example.com/again' } }); assert.equal((await fetchPage(U, { fetchImpl: loop, lookup: pub })).code, 'redirects');
  const hop = async (u) => (u === U ? res('', { status: 301, headers: { location: '/moved' } }) : res(HTML)); const moved = await fetchPage(U, { fetchImpl: hop, lookup: pub }); assert.equal(moved.ok, true); assert.equal(moved.finalUrl, 'https://example.com/moved');
  for (const a of ['127.0.0.1', '::1', '10.1.2.3', '172.20.0.1', '192.168.0.1', '169.254.1.1', '100.64.0.1', '::ffff:127.0.0.1', 'fd00::1', 'fe80::1']) assert.equal(isPrivateAddress(a), true, a); assert.equal(isPrivateAddress('93.184.216.34'), false); assert.equal(isPrivateAddress('2606:4700::1111'), false);
});

test('fetch: errors are clear (404, 403, DNS, timeout, not a web page), PDFs get a title only, big pages are cut, other charsets decode', async () => {
  assert.equal((await fetchPage(U, { fetchImpl: async () => res('', { status: 404 }), lookup: pub })).code, 'http_404');
  assert.match((await fetchPage(U, { fetchImpl: async () => res('', { status: 403 }), lookup: pub })).error, /block automated/);
  assert.equal((await fetchPage(U, { fetchImpl: async () => res(HTML), lookup: async () => { throw new Error('ENOTFOUND'); } })).code, 'dns');
  assert.equal((await fetchPage(U, { fetchImpl: async (u, o) => new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(new Error('aborted')))), lookup: pub, timeoutMs: 20 })).code, 'timeout');
  assert.equal((await fetchPage(U, { fetchImpl: async () => res('{}', { type: 'application/json' }), lookup: pub })).code, 'unsupported');
  const pdf = await fetchPage('https://example.com/files/Attention%20Paper.pdf', { fetchImpl: async () => res('%PDF', { type: 'application/pdf' }), lookup: pub }); assert.equal(pdf.ok, true); assert.equal(pdf.page.title, 'Attention Paper'); assert.equal(pdf.page.pdf, true);
  const big = '<title>Big</title><p>' + 'lorem ipsum dolor sit amet '.repeat(200000) + '</p>'; const cut = await fetchPage(U, { fetchImpl: async () => res(big), lookup: pub, maxBytes: 50000 }); assert.equal(cut.ok, true); assert.equal(cut.page.title, 'Big'); assert.ok(cut.page.text.length <= 8000);
  const latin = Uint8Array.from(Buffer.from('<html><head><title>Caf\xe9 au lait</title></head><body><p>' + 'x'.repeat(80) + '</p></body></html>', 'latin1')); assert.equal((await fetchPage(U, { fetchImpl: async () => res(latin, { type: 'text/html; charset=iso-8859-1' }), lookup: pub })).page.title, 'Café au lait');
});

/* ---------------- headless tools (Hermes / Claude Code / MCP) ---------------- */
function mem() { const cols = { knowledge: {}, tasks: {}, topics: {}, instagram: {}, meta: {} }; return { cols, store: { all: async (c) => JSON.parse(JSON.stringify(cols[c] || {})), put: async (c, id, d) => { (cols[c] = cols[c] || {})[id] = JSON.parse(JSON.stringify(d)); }, del: async (c, id) => { delete cols[c][id]; } } }; }
const run = (reg, tool, args, ctx = {}) => AC.call(reg, tool, args, ctx);
const okPage = async (url) => ({ ok: true, finalUrl: url, status: 200, page: S.extractPage(HTML, url) });

test('site_add: saves, describes (automatically, or by the assistant when it passes a summary), never duplicates, still saves when the page cannot be read', async () => {
  const { cols, store } = mem(); const reg = makeTools(store, { fetchPage: okPage });
  const a = (await run(reg, 'site_add', { url: U + '?utm_source=x' })).result; assert.equal(a.described_by, 'auto'); assert.equal(a.page_read, true); assert.match(a.excerpt.text, /self-attention/); assert.match(a.next, /site_describe/); assert.equal(a.category, 'AI › LLMs & transformers');
  assert.deepEqual(Object.keys(cols.knowledge).sort(), ['k-sites', S.siteId(U)].sort()); assert.equal(cols.knowledge[S.siteId(U)].links[0].tk, 'page');
  assert.equal((await run(reg, 'site_add', { url: 'https://www.example.com/blog/transformers/' })).result.already_saved, true); assert.equal(Object.keys(cols.knowledge).length, 2);
  const b = (await run(reg, 'site_add', { url: 'https://example.com/other', summary: 'Guide to vector databases for retrieval.', key_points: ['indexes', 'ANN search'], tags: ['rag', 'vectors'], category: 'AI', subcategory: 'Agents · RAG · prompting', note: 'read later' })).result;
  assert.equal(b.described_by, 'assistant'); const d = cols.knowledge[b.id]; assert.match(d.notes, /^Guide to vector databases/); assert.match(d.notes, /MY NOTES —\nread later/); assert.ok(d.meta.tags.includes('rag')); assert.equal(d.meta.domain, 'agents');
  const down = makeTools(mem().store, { fetchPage: async () => ({ ok: false, code: 'http_403', error: 'The site answered 403 (it may block automated readers).' }) }); const x = (await run(down, 'site_add', { url: 'https://blocked.example.com/p', summary: 'My own description.' })).result; assert.equal(x.page_read, false); assert.match(x.read_error, /403/);
  assert.equal((await run(reg, 'site_add', { url: 'http://localhost/admin' })).ok, false); assert.equal((await run(reg, 'site_add', { url: 'javascript:alert(1)' })).ok, false);
  assert.equal(K.health(Object.entries(cols.knowledge).map(([id, dd]) => K.normalize(dd, id))).length, 0, 'the graph stays healthy');
});

test('site_describe rewrites the description and keeps MY NOTES; site_search finds by word, tag, category, page text and meaning; site_list; categories', async () => {
  const { cols, store } = mem(); const reg = makeTools(store, { fetchPage: okPage });
  const id = (await run(reg, 'site_add', { url: U, note: 'for my RAG project' })).result.id;
  assert.equal((await run(reg, 'site_describe', { id, summary: 'Deep dive on transformers and attention for LLM builders.', key_points: ['self-attention', 'positional encodings'], tags: ['transformers', 'nlp'] })).ok, true);
  const d = cols.knowledge[id]; assert.match(d.notes, /^Deep dive on transformers/); assert.match(d.notes, /for my RAG project$/); assert.match(d.notes, /described by an assistant/); assert.equal(d.links[0].tk, 'page', 'page text kept');
  await run(reg, 'atlas_create', { title: 'Not a website', notes: 'transformers too' });
  assert.equal((await run(reg, 'site_describe', { id: (await run(reg, 'atlas_search', { query: 'Not a website' })).result[0].id, summary: 'x' })).ok, false);
  const find = async (q) => (await run(reg, 'site_search', { query: q })).result;
  assert.equal((await find('quirkword-zanzibar'))[0].id, id, 'a word only the page says'); assert.equal((await find('ai'))[0].id, id, 'the broad subject finds it'); assert.equal((await find('nlp'))[0].id, id);
  const first = (await find('transformers'))[0]; assert.equal(first.url, U); assert.equal(first.host, 'example.com'); assert.match(first.description, /Deep dive/); assert.equal((await find('zebra')).length, 0);
  assert.equal((await run(reg, 'site_list', {})).result.length, 1);
  const cats = (await run(reg, 'atlas_categories', {})).result; assert.equal(cats.find((c) => c.category === 'AI').subcategories.find((s) => s.name === 'LLMs & transformers').items, 2, 'the website and the note that mentions transformers');
  assert.equal((await run(reg, 'atlas_categorize', { id, category: 'Career', subcategory: '' })).ok, true); assert.equal(cols.knowledge[id].meta.domain, 'c-career'); assert.equal((await run(reg, 'atlas_categorize', { id, category: 'Nope' })).ok, false);
});

test('video_add and reel_add: stable ids, no duplicates, assistant-written descriptions, Reels & Clips doc + Atlas item', async () => {
  const { cols, store } = mem(); const oembed = async (u) => (String(u).includes('oembed') ? { ok: true, json: async () => ({ title: 'Neural networks', author_name: '3Blue1Brown' }) } : { ok: false });
  const reg = makeTools(store, { fetchPage: okPage, fetchImpl: oembed });
  const v = (await run(reg, 'video_add', { url: 'https://youtu.be/aircAruvnKk', tags: ['nn'] })).result; assert.equal(v.title, 'Neural networks'); assert.ok(cols.knowledge['k-videos']); assert.ok(cols.knowledge[v.id].meta.tags.includes('nn'));
  assert.equal((await run(reg, 'video_add', { url: 'https://www.youtube.com/watch?v=aircAruvnKk' })).result.already_saved, true); assert.equal((await run(reg, 'video_add', { url: 'https://example.com' })).ok, false);
  const parent = (await run(reg, 'atlas_create', { title: 'Backprop', type: 'topic' })).result.id; assert.equal((await run(reg, 'video_add', { url: 'https://youtu.be/IHZwWFHWa-w', attach_to: 'Backprop' })).ok, true); assert.equal(cols.knowledge[parent].links.length, 1);
  const r = (await run(reg, 'reel_add', { url: 'https://www.instagram.com/reel/ABC123/?igsh=1', caption: 'LoRA fine-tuning in 60 seconds', summary: 'Explains low-rank adapters for cheap fine-tuning.', key_points: ['freeze base', 'train A and B'], tags: ['lora', 'finetuning'], category: 'AI' })).result;
  assert.match(r.id, /^k-reel-/); assert.equal(r.described_by, 'assistant'); const ig = Object.values(cols.instagram)[0]; assert.equal(ig.kbId, r.id); assert.equal(ig.result.engine, 'assistant'); assert.ok(cols.knowledge[r.id].meta.tags.includes('instagram'));
  assert.equal((await run(reg, 'reel_add', { url: 'https://www.instagram.com/reel/ABC123/' })).result.already_saved, true); assert.equal(Object.keys(cols.instagram).length, 1); assert.equal((await run(reg, 'reel_add', { url: 'https://example.com/x' })).ok, false);
});

test('a sloppy small model can add a website through the same loop; the prompt lists the new tools', async () => {
  const { cols, store } = mem(); const reg = makeTools(store, { fetchPage: okPage });
  assert.match(AC.systemPrompt(reg, {}), /site_add/); assert.match(AC.catalogLines(reg, {}), /site_search/);
  const out = await AC.call(reg, 'site_ad', { url: U }); assert.equal(out.ok, false); assert.match(out.hint, /site_add/);
  const fixed = await AC.call(reg, 'site_add', { link: U }); assert.ok(fixed.ok || /url/.test(fixed.error || ''), 'a misnamed argument is repaired or explained'); void cols;
});
