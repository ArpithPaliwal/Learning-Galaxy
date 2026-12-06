// YouTube description + captions saved with Atlas links, and found by search. Never a made-up transcript.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { captionsToText, pickTrack, clip, idOf, fetchYoutubeText, MAX_TEXT } from '../scripts/yt-text.mjs';
import { planEnrich, applyText } from '../scripts/atlas-attach.mjs';
import { contentHash } from '../scripts/lib/notion-mirror.mjs';

const req = createRequire(import.meta.url);
const K = req('../app/lg-knowledge-core.js');
const S = req('../app/lg-semantic-core.js');
let n = 0; const rnd = () => ((++n * 0.123456789) % 1);
const mk = (title, extra = {}) => K.makeItem({ title, ...extra }, { rnd, now: 1000 });

test('captionsToText reads json3 and xml, drops sound tags, squashes whitespace', () => {
  const j = JSON.stringify({ events: [{ segs: [{ utf8: 'hello ' }, { utf8: 'world' }] }, { segs: [{ utf8: '\n' }] }, { segs: [{ utf8: '[Music]' }] }, { segs: [{ utf8: 'second   line' }] }] });
  assert.equal(captionsToText(j), 'hello world second line');
  assert.equal(captionsToText('<transcript><text start="0">a &amp; b</text><text start="1">c&#39;s</text></transcript>'), "a & b c's");
  assert.equal(captionsToText(''), ''); assert.equal(captionsToText('garbage'), '');
});
test('pickTrack prefers manual English, then manual, then auto English; idOf and clip behave', () => {
  const t = [{ baseUrl: 'a', languageCode: 'en', kind: 'asr' }, { baseUrl: 'b', languageCode: 'hi' }, { baseUrl: 'c', languageCode: 'en' }];
  assert.equal(pickTrack(t).baseUrl, 'c'); assert.equal(pickTrack(t.slice(0, 2)).baseUrl, 'b'); assert.equal(pickTrack([t[0]]).baseUrl, 'a'); assert.equal(pickTrack([]), null);
  assert.equal(idOf('https://youtu.be/zduSFxRajkE?t=5'), 'zduSFxRajkE'); assert.equal(idOf('https://www.youtube.com/shorts/aircAruvnKk'), 'aircAruvnKk'); assert.equal(idOf('https://example.com/watch?v=aircAruvnKk'), '');
  assert.ok(clip('word '.repeat(5000), 100).length <= 101); assert.equal(clip('short', 100), 'short');
});

const page = (extra = {}) => 'x ytInitialPlayerResponse = ' + JSON.stringify({ videoDetails: { title: 'T', author: 'A', shortDescription: 'About   RAG\nand chunking', lengthSeconds: '90' }, captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ baseUrl: 'https://yt.test/cap?x=1', languageCode: 'en', kind: 'asr' }] } }, ...extra }) + '; var meta = 1;';
test('fetchYoutubeText: captions when available', async () => {
  const fetcher = async (u) => (u.includes('oembed') ? JSON.stringify({ title: 'T', author_name: 'A' }) : u.includes('/cap') ? JSON.stringify({ events: [{ segs: [{ utf8: 'chunk your documents' }] }] }) : page());
  const r = await fetchYoutubeText('zduSFxRajkE', { fetcher, ytdlp: () => ({ text: '' }) });
  assert.equal(r.textKind, 'auto captions'); assert.equal(r.text, 'chunk your documents'); assert.equal(r.desc, 'About RAG and chunking'); assert.equal(r.channel, 'A');
});
test('fetchYoutubeText: YouTube blocks captions -> yt-dlp fallback; if that fails too it says "description", never invents text', async () => {
  const empty = async (u) => (u.includes('oembed') ? '{}' : u.includes('/cap') ? '' : page());
  const viaDlp = await fetchYoutubeText('zduSFxRajkE', { fetcher: empty, ytdlp: () => ({ text: 'from the fallback', kind: 'captions' }) });
  assert.equal(viaDlp.textKind, 'captions'); assert.equal(viaDlp.text, 'from the fallback');
  const none = await fetchYoutubeText('zduSFxRajkE', { fetcher: empty, ytdlp: () => ({ text: '', note: 'yt-dlp is not installed' }) });
  assert.equal(none.text, ''); assert.equal(none.textKind, 'description'); assert.match(none.note, /not installed/); assert.match(none.desc, /RAG/);
  const noCaps = await fetchYoutubeText('zduSFxRajkE', { fetcher: async (u) => (u.includes('oembed') ? '{}' : page({ captions: undefined })), ytdlp: () => ({ text: 'x' }) });
  assert.equal(noCaps.textKind, 'description'); assert.equal(noCaps.text, '', 'a video with no caption tracks is not sent to yt-dlp');
  const blocked = await fetchYoutubeText('zduSFxRajkE', { fetcher: async (u) => (u.includes('oembed') ? '{}' : 'x ytInitialPlayerResponse = {"playabilityStatus":{"status":"LOGIN_REQUIRED"}}; var a=1;'), ytdlp: () => ({ text: 'rescued', kind: 'captions' }) });
  assert.equal(blocked.text, 'rescued', 'a bot-check page is not "no captions": yt-dlp is asked');
  assert.match((await fetchYoutubeText('zduSFxRajkE', { fetcher: async (u) => (u.includes('oembed') ? '{}' : 'x ytInitialPlayerResponse = {"playabilityStatus":{}}; var a=1;'), ytdlp: () => ({ text: '' }) })).note, /bot check/);
  await assert.rejects(() => fetchYoutubeText('https://example.com'), /not a YouTube/);
  const big = await fetchYoutubeText('zduSFxRajkE', { fetcher: async (u) => (u.includes('oembed') ? '{}' : u.includes('/cap') ? JSON.stringify({ events: [{ segs: [{ utf8: 'w '.repeat(20000) }] }] }) : page()), ytdlp: () => ({ text: '' }), maxChars: 1000 });
  assert.ok(big.text.length <= 1001 && MAX_TEXT > 1000);
});

const doc = () => ({ title: 'RAG', type: 'topic', notes: 'my notes', links: [{ label: 'vid', url: 'https://www.youtube.com/watch?v=zduSFxRajkE', src: 'claude', why: 'good' }, { label: 'paper', url: 'https://arxiv.org/abs/2005.11401' }, { label: 'done', url: 'https://youtu.be/aircAruvnKk', tk: 'none' }], rels: [{ to: 'x', label: 'y' }], meta: { tags: ['a'] } });
test('planEnrich picks only YouTube links never tried; applyText touches only desc/text/tk', () => {
  const docs = { a: doc(), b: { ...doc(), meta: { inbox: true } }, c: null, d: { title: 'x', links: [{ url: 'https://www.youtube.com/watch?v=zduSFxRajkE' }] } };
  const p = planEnrich(docs, { limit: 10 }); assert.deepEqual(p.map((x) => x.id + ':' + x.vid), ['a:zduSFxRajkE', 'd:zduSFxRajkE']);
  const d = doc(), before = JSON.stringify(d);
  const out = applyText(d, [{ id: 'zduSFxRajkE', desc: 'About RAG', text: 'chunk it', textKind: 'auto captions' }]);
  assert.equal(JSON.stringify(d), before, 'input not mutated'); assert.equal(out.changed, 1);
  assert.deepEqual(out.doc.links[0], { label: 'vid', url: 'https://www.youtube.com/watch?v=zduSFxRajkE', src: 'claude', why: 'good', desc: 'About RAG', text: 'chunk it', tk: 'auto captions' });
  assert.deepEqual(out.doc.links[1], d.links[1]); assert.deepEqual(out.doc.links[2], d.links[2]); assert.equal(out.doc.notes, 'my notes'); assert.deepEqual(out.doc.rels, d.rels);
  assert.equal(applyText(out.doc, [{ id: 'zduSFxRajkE', text: 'other' }]).changed, 0, 'already has text: never overwritten');
  assert.equal(applyText(d, [{ id: 'zduSFxRajkE', desc: '', text: '' }]).doc.links[0].tk, 'none', 'nothing available -> marked none, not retried');
  assert.equal(planEnrich({ a: out.doc }, {}).length, 0);
});

test('upgrade (PC run): description-only videos get one caption attempt; captions are never overwritten; no endless retries', () => {
  const d = { title: 'x', links: [{ label: 'a', url: 'https://youtu.be/zduSFxRajkE', desc: 'short', tk: 'description' }, { label: 'b', url: 'https://youtu.be/aircAruvnKk', desc: 'd', text: 'real', tk: 'captions' }, { label: 'c', url: 'https://youtu.be/dQw4w9WgXcQ', desc: 'd', tk: 'description', tt: 5 }] };
  assert.deepEqual(planEnrich({ x: d }, {}).map((p) => p.vid), [], 'GitHub-style run never re-reads description-only links');
  assert.deepEqual(planEnrich({ x: d }, { upgrade: true }).map((p) => p.vid), ['zduSFxRajkE'], 'only the one never tried from a PC');
  const out = applyText(d, [{ id: 'zduSFxRajkE', desc: 'a much longer description', text: 'the transcript', textKind: 'captions' }, { id: 'aircAruvnKk', text: 'x' }, { id: 'dQw4w9WgXcQ', text: 'y' }], { upgrade: true, now: 99 });
  assert.equal(out.changed, 1); assert.deepEqual(out.doc.links[0], { label: 'a', url: 'https://youtu.be/zduSFxRajkE', desc: 'a much longer description', text: 'the transcript', tk: 'captions', tt: 99 }); assert.equal(out.doc.links[1].text, 'real'); assert.equal(out.doc.links[2].text, undefined);
  const none = applyText(d, [{ id: 'zduSFxRajkE', desc: 'short', text: '' }], { upgrade: true, now: 7 }).doc.links[0]; assert.equal(none.tk, 'description'); assert.equal(none.tt, 7); assert.equal(planEnrich({ x: { links: [none] } }, { upgrade: true }).length, 0, 'attempted once, not retried');
  assert.equal(K.normalize({ title: 'x', links: [{ url: 'https://a.com', tt: 12 }, { url: 'https://b.com', tt: 'junk' }] }, 'k-z').links.map((l) => l.tt).join(), '12,');
});
test('Atlas search finds a word only said in a video (transcript or description) and says so', () => {
  const a = mk('Retrieval', { links: [{ label: 'Intro video', url: 'https://www.youtube.com/watch?v=zduSFxRajkE', text: 'first you do the chunking of long documents into passages', tk: 'captions' }] });
  const b = mk('Cooking'); const c = mk('Pasta', { links: [{ label: 'x', url: 'https://www.youtube.com/watch?v=aircAruvnKk', desc: 'boil water, never salt late', tk: 'description' }] });
  const r = K.search([a, b, c], 'chunking'); assert.deepEqual(r.map((x) => x.id), [a.id]); assert.equal(r[0].videoHit, true); assert.equal(r[0].noteHit, false); assert.match(r[0].snippet, /^🎬 Intro video: .*chunking/);
  assert.deepEqual(K.search([a, b, c], 'boil water').map((x) => x.id), [c.id]);
  assert.deepEqual(K.search([a, b, c], 'retrieval chunking').map((x) => x.id), [a.id], 'title word + video word (AND across fields)');
  assert.equal(K.search([a, b, c], 'nonsense').length, 0);
  const m = mk('Splitting text', { notes: 'about splitting', links: [{ label: 'v', url: 'https://youtu.be/zduSFxRajkE', text: 'the regex pattern does it' }] });
  const mr = K.search([m], 'regex splitting')[0]; assert.match(mr.snippet, /^🎬 v: .*regex/, 'the snippet points at the video for the word only it says'); assert.equal(mr.videoHit, true); assert.equal(mr.noteHit, true);
  // a title hit still outranks a video-only hit
  const t = mk('Chunking strategies'); assert.equal(K.search([a, t], 'chunking')[0].id, t.id);
});
test('normalize keeps desc/text/tk (and drops a bad tk), so a sync or edit never loses them', () => {
  const it = K.normalize({ title: 'x', links: [{ label: 'v', url: 'https://youtu.be/zduSFxRajkE', desc: 'd', text: 't', tk: 'captions' }, { label: 'w', url: 'https://a.com', text: 'z', tk: 'weird' }] }, 'k-x');
  assert.deepEqual(it.links[0], { label: 'v', url: 'https://youtu.be/zduSFxRajkE', desc: 'd', text: 't', tk: 'captions' }); assert.equal(it.links[1].tk, undefined); assert.equal(it.links[1].text, 'z');
  assert.equal(K.normalize({ title: 'x', links: [{ url: 'https://a.com', text: 'y'.repeat(20000) }] }, 'k-y').links[0].text.length, 8000);
});
test('meaning search embeds a short slice of the video text; Notion is not rewritten and never gets the transcript', () => {
  const a = mk('Retrieval', { links: [{ label: 'v', url: 'https://youtu.be/zduSFxRajkE', desc: 'About chunking', text: 'overlap windows between passages '.repeat(40) }] });
  const t = S.itemText(a); assert.match(t, /About chunking/); assert.match(t, /overlap windows/); assert.ok(t.length < 1700);
  const plain = mk('Retrieval', { id: 'k-same', links: [{ label: 'v', url: 'https://youtu.be/zduSFxRajkE' }] }), withText = K.normalize({ ...plain, links: [{ ...plain.links[0], desc: 'd', text: 't', tk: 'captions' }] }, 'k-same');
  assert.equal(contentHash(plain, [plain]), contentHash(withText, [withText]));
  const src = readFileSync('scripts/lib/notion-mirror.mjs', 'utf8'); assert.ok(!/l\.(text|desc)\b|link\.(text|desc)\b/.test(src), 'the mirror must not read link text/desc'); assert.match(src, /\{ desc, text, tk, tt, \.\.\.rest \}/);
});
test('wiring: workflow, menu button, Jarvis tool and job prompts', () => {
  const y = readFileSync('.github/workflows/video-text.yml', 'utf8'), kn = readFileSync('app/lg-knowledge.js', 'utf8'), ag = readFileSync('app/lg-agent.js', 'utf8');
  assert.match(y, /atlas-attach\.mjs enrich/); assert.match(y, /yt-dlp/); assert.match(y, /workflow_run/); assert.match(y, /Atlas research/); assert.ok(!/CLAUDE_CODE|ANTHROPIC/.test(y), 'no model, no Claude secret');
  assert.match(kn, /runWorkflow\('video-text\.yml'/); assert.match(ag, /name: 'atlas_video_text'/);
  assert.match(readFileSync('jobs/atlas-research.md', 'utf8'), /Do NOT copy or summarise video transcripts/); assert.match(readFileSync('jobs/daily.md', 'utf8'), /never write a transcript yourself/);
});

test('YouTube playlists are recognised, previewable (embed) and kept as videos in the tile', () => {
  const k = K.linkKind('https://www.youtube.com/playlist?list=PLZHQObOWTQDNU6R1_67000Dx_ZCJB-3pi');
  assert.equal(k.kind, 'playlist'); assert.equal(k.id, 'PLZHQObOWTQDNU6R1_67000Dx_ZCJB-3pi'); assert.match(k.embed, /videoseries\?list=PLZHQ/);
  assert.equal(K.linkKind('https://www.youtube.com/watch?v=aircAruvnKk&list=PLZHQObOWTQDNU6R1_67000Dx_ZCJB-3pi').kind, 'youtube', 'a video inside a playlist is still a video');
  assert.match(readFileSync('jobs/atlas-research.md', 'utf8'), /PLAYLIST/); assert.match(readFileSync('app/lg-knowledge.js', 'utf8'), /k\.kind === 'playlist'/);
});
