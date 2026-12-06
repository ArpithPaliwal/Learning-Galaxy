#!/usr/bin/env node
// Fetch what a public YouTube video says about itself: title, channel, description and (when YouTube allows it) captions.
//   node scripts/yt-text.mjs <url|id> [maxChars]      prints one JSON object to stdout
// Honest by design: if captions cannot be fetched (none exist, or YouTube blocks this IP) `text` is "" and `textKind` is "description";
// it never invents a transcript. No dependencies, no login, no API key. Output is untrusted page data.
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const MAX_TEXT = 8000, MAX_DESC = 800;
export const idOf = (s) => { const m = String(s || '').match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{11})/) || String(s || '').match(/^([\w-]{11})$/); return m ? m[1] : ''; };
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const decode = (t) => String(t || '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
const squash = (s) => String(s || '').replace(/\s+/g, ' ').trim();

/** Pure: caption payload (json3 or xml) -> plain text. */
export function captionsToText(payload) {
  let s = String(payload || ''); if (!s.trim()) return '';
  try { const j = JSON.parse(s); const out = []; for (const e of j.events || []) { const seg = (e.segs || []).map((x) => x.utf8 || '').join(''); if (seg.trim()) out.push(seg); } return squash(out.join(' ').replace(/\[[^\]]{1,20}\]/g, ' ')); } catch { /* not json */ }
  const out = []; for (const m of s.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/g)) out.push(decode(m[1].replace(/<[^>]+>/g, '')));
  return squash(out.join(' '));
}
/** Pure: pick the best caption track (manual English > any manual > auto English > first). */
export function pickTrack(tracks) {
  const t = Array.isArray(tracks) ? tracks.filter((x) => x && x.baseUrl) : []; if (!t.length) return null;
  const en = (x) => /^en/i.test(x.languageCode || ''), auto = (x) => x.kind === 'asr';
  return t.find((x) => en(x) && !auto(x)) || t.find((x) => !auto(x)) || t.find((x) => en(x)) || t[0];
}
/** Pure: cut at a sentence/word boundary. */
export const clip = (s, n) => { s = String(s || ''); if (s.length <= n) return s; const c = s.slice(0, n); const i = Math.max(c.lastIndexOf('. '), c.lastIndexOf(' ')); return (i > n * 0.6 ? c.slice(0, i) : c).trim() + '…'; };

/** Fallback: yt-dlp (if installed: `yt-dlp` or `python -m yt_dlp`) knows how to get captions YouTube hides from plain requests. */
export function captionsViaYtDlp(id, lang = 'en') {
  const dir = mkdtempSync(join(tmpdir(), 'ytt-'));
  try {
    const args = ['--skip-download', '--write-subs', '--write-auto-subs', '--sub-langs', lang + '.*,' + lang, '--sub-format', 'json3', '--no-warnings', '--no-playlist', '--socket-timeout', '20', '-o', join(dir, '%(id)s.%(ext)s'), 'https://www.youtube.com/watch?v=' + id];
    let r = spawnSync('yt-dlp', args, { timeout: 90000, encoding: 'utf8' });
    if (r.error) for (const py of ['py', 'python', 'python3']) { r = spawnSync(py, ['-m', 'yt_dlp', ...args], { timeout: 90000, encoding: 'utf8' }); if (!r.error && !/No module named/i.test(String(r.stderr || ''))) break; }
    if (r.error || /No module named/i.test(String(r.stderr || ''))) return { text: '', note: 'yt-dlp is not installed' };
    const f = readdirSync(dir).filter((x) => x.endsWith('.json3')).sort((a, b) => (/orig/.test(a) ? 1 : 0) - (/orig/.test(b) ? 1 : 0))[0];
    if (!f) return { text: '', note: 'yt-dlp found no captions (' + String(r.stderr || '').split('\n').filter(Boolean).pop().slice(0, 120) + ')' };
    return { text: captionsToText(readFileSync(join(dir, f), 'utf8')), kind: /orig|asr/.test(f) ? 'auto captions' : 'captions' };
  } catch (e) { return { text: '', note: 'yt-dlp: ' + e.message }; } finally { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } }
}

async function get(url, o = {}) { const r = await fetch(url, { ...o, headers: { 'user-agent': UA, 'accept-language': 'en-US,en;q=0.9', ...(o.headers || {}) } }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); }

export async function fetchYoutubeText(input, { maxChars = MAX_TEXT, fetcher = get, ytdlp = captionsViaYtDlp } = {}) {
  const id = idOf(input); if (!id) throw new Error('not a YouTube video link');
  const out = { id, url: 'https://www.youtube.com/watch?v=' + id, title: '', channel: '', desc: '', text: '', textKind: 'none', note: '' };
  try { const o = JSON.parse(await fetcher('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(out.url))); out.title = squash(o.title); out.channel = squash(o.author_name); } catch { /* oembed is optional */ }
  let player = null;
  try {
    const html = await fetcher(out.url + '&hl=en', { headers: { cookie: 'CONSENT=YES+1' } });
    const m = html.match(/ytInitialPlayerResponse\s*=\s*(\{[\s\S]*?\});\s*(?:var|<\/script>)/); if (m) player = JSON.parse(m[1]);
    if (!out.title) { const t = html.match(/<meta name="title" content="([^"]*)"/); if (t) out.title = squash(decode(t[1])); }
    if (!player || !player.videoDetails) { const d = html.match(/<meta name="description" content="([^"]*)"/); if (d) out.desc = clip(squash(decode(d[1])), MAX_DESC); }
  } catch (e) { out.note = 'page: ' + e.message; }
  if (player && player.videoDetails) { out.desc = clip(squash(player.videoDetails.shortDescription), MAX_DESC); out.title = out.title || squash(player.videoDetails.title); out.channel = out.channel || squash(player.videoDetails.author); out.seconds = +player.videoDetails.lengthSeconds || 0; }
  const tracks = player && player.captions && player.captions.playerCaptionsTracklistRenderer && player.captions.playerCaptionsTracklistRenderer.captionTracks;
  const tr = pickTrack(tracks);
  if (tr) { try { let u = tr.baseUrl.replace(/&fmt=\w+/, ''); const body = await fetcher(u + '&fmt=json3'); const text = captionsToText(body) || captionsToText(await fetcher(u)); if (text) { out.text = clip(text, maxChars); out.textKind = tr.kind === 'asr' ? 'auto captions' : 'captions'; out.lang = tr.languageCode; } } catch (e) { out.note = ((out.note ? out.note + '; ' : '') + 'captions: ' + e.message).slice(0, 200); } }
  if (!out.text && (tracks ? tracks.length > 0 : !(player && player.videoDetails)) && ytdlp) { /* no tracks listed = the video has none, so don't ask yt-dlp; only ask when the page itself could not be read */ const y = ytdlp(id); if (y.text) { out.text = clip(y.text, maxChars); out.textKind = y.kind || 'captions'; out.note = ''; } else if (y.note) out.note = ((out.note ? out.note + '; ' : '') + y.note).slice(0, 220); }
  if (!out.text) { out.textKind = out.desc ? 'description' : 'none'; out.note = out.note || (tracks && tracks.length ? 'captions could not be downloaded from here' : player && player.videoDetails ? 'this video has no captions' : 'YouTube did not show the video page to this server (bot check), so captions could not be read'); }
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [a, n] = process.argv.slice(2); if (!a) { console.error('usage: yt-text.mjs <url|id> [maxChars]'); process.exit(2); }
  try { console.log(JSON.stringify(await fetchYoutubeText(a, { maxChars: Math.max(500, Math.min(20000, +n || MAX_TEXT)) }), null, 1)); } catch (e) { console.error(e.message); process.exit(1); }
}
