#!/usr/bin/env node
// Safe writer for the Atlas research job (Claude Code in GitHub Actions). The model never patches documents directly: it hands over a
// small list of resources per item and THIS script merges them, so a wrong or hostile answer cannot damage anything.
//   node scripts/atlas-attach.mjs list [limit]                 items worth researching (JSON), least-linked first
//   node scripts/atlas-attach.mjs attach <itemId> <file|->     attach [{url,label,why}] to one item
//   node scripts/atlas-attach.mjs enrich [limit] [--upgrade]   save each YouTube link's description + captions (fetched from YouTube itself, never written by a model).
//                                                              --upgrade (run on the learner's PC, where YouTube allows caption downloads): also give description-only videos one caption attempt
//   node scripts/atlas-attach.mjs skip <itemId>                mark an item as looked at (nothing found) so it is not retried for 14 days
// Guarantees: existing links/notes/relations/hierarchy are never changed or removed; only http(s) links; no duplicates; at most 4 new
// links per item per run; `src:"claude"` marks provenance; meta.researched = now; the item must already exist (nothing is created or deleted).
// Needs SUPABASE_URL, SUPABASE_SERVICE_KEY (and LG_USER_ID if several users) like scripts/db.mjs.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fetchYoutubeText, idOf, MAX_TEXT, MAX_DESC } from './yt-text.mjs';

export const MAX_NEW = 4, RETRY_DAYS = 14;
const isUrl = (u) => { try { const x = new URL(String(u).trim()); return (x.protocol === 'http:' || x.protocol === 'https:') && !!x.hostname.includes('.') && !/^(localhost|127\.|10\.|192\.168\.)/.test(x.hostname); } catch { return false; } };
const canon = (u) => { try { const x = new URL(String(u).trim()); x.hash = ''; for (const k of [...x.searchParams.keys()]) if (/^(utm_|fbclid|gclid|si$|feature$)/.test(k)) x.searchParams.delete(k); let h = x.hostname.replace(/^www\./, ''); if (h === 'youtu.be') return 'youtube.com/watch?v=' + x.pathname.slice(1); return h + x.pathname.replace(/\/$/, '') + x.search; } catch { return String(u); } };

/** Pure: merge researched resources into an existing knowledge doc. Returns {doc, added:[...], skipped:[...]} */
export function applyResearch(doc, resources, now = Date.now()) {
  const links = Array.isArray(doc.links) ? doc.links.slice() : []; const have = new Set(links.map((l) => canon(l.url))); const added = [], skipped = [];
  for (const r of Array.isArray(resources) ? resources : []) {
    if (added.length >= MAX_NEW) { skipped.push({ url: r && r.url, why: 'limit' }); continue; }
    if (!r || !isUrl(r.url)) { skipped.push({ url: r && r.url, why: 'not a public http(s) link' }); continue; }
    if (have.has(canon(r.url))) { skipped.push({ url: r.url, why: 'already attached' }); continue; }
    const link = { label: String(r.label || '').replace(/\s+/g, ' ').trim().slice(0, 200), url: String(r.url).trim(), src: 'claude' }; const why = String(r.why || '').replace(/\s+/g, ' ').trim().slice(0, 240); if (why) link.why = why;
    links.push(link); have.add(canon(r.url)); added.push(link);
  }
  const meta = { ...(doc.meta && typeof doc.meta === 'object' ? doc.meta : {}), researched: now };
  return { doc: { ...doc, links, meta }, added, skipped };
}
const TK = ['captions', 'auto captions', 'description', 'none'];
/** Pure: YouTube links (any item) that have no description/transcript yet and were never tried. Newest-researched items first. */
export function planEnrich(docs, { limit = 25, upgrade = false } = {}) {
  const out = [];
  for (const [id, d] of Object.entries(docs)) { if (!d || typeof d !== 'object' || (d.meta && d.meta.inbox)) continue; for (const l of Array.isArray(d.links) ? d.links : []) { const vid = idOf(l && l.url); if (vid && ((!l.tk && !l.text && !l.desc) || (upgrade && l.tk === 'description' && !l.text && !l.tt))) out.push({ id, url: l.url, vid, label: l.label || '' }); } }
  const seen = new Set(); return out.filter((x) => { const k = x.id + x.vid; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, Math.max(1, Math.min(60, limit)));
}
/** Pure: write fetched video text onto the matching links of one doc. Only desc/text/tk are touched; everything else stays byte-for-byte. */
export function applyText(doc, results, { upgrade = false, now = Date.now() } = {}) {
  const byVid = new Map((results || []).filter((r) => r && r.id).map((r) => [r.id, r])); let n = 0;
  const links = (Array.isArray(doc.links) ? doc.links : []).map((l) => { const r = byVid.get(idOf(l && l.url)); const fresh = !l.tk && !l.text && !l.desc, up = upgrade && l && l.tk === 'description' && !l.text && !l.tt; if (!r || !(fresh || up)) return l;
    const text = String(r.text || '').slice(0, MAX_TEXT), desc = String(r.desc || '').slice(0, MAX_DESC), tk = text ? (r.textKind === 'auto captions' ? 'auto captions' : 'captions') : desc ? 'description' : 'none';
    n++; const keepDesc = desc && (!l.desc || desc.length >= l.desc.length) ? desc : l.desc; return { ...l, ...(keepDesc ? { desc: keepDesc } : {}), ...(text ? { text } : {}), tk: TK.includes(tk) ? tk : 'none', ...(upgrade ? { tt: now } : {}) }; });
  return { doc: n ? { ...doc, links } : doc, changed: n };
}
/** Pure: which items deserve research now, least-linked first. scope = item id or 'all'. */
export function pickItems(docs, { limit = 12, now = Date.now(), scope = 'all' } = {}) {
  const rows = Object.entries(docs).filter(([, d]) => d && typeof d === 'object');
  if (scope && scope !== 'all') return rows.filter(([id]) => id === scope).map(([id, d]) => ({ id, title: d.title, type: d.type, notes: String(d.notes || '').slice(0, 300), tags: (d.meta && d.meta.tags) || [], links: (d.links || []).length }));
  const fresh = (d) => d.meta && d.meta.researched && now - d.meta.researched < RETRY_DAYS * 864e5;
  return rows.filter(([, d]) => !(d.meta && d.meta.inbox) && d.title && !fresh(d) && d.type !== 'resource')
    .sort((a, b) => (a[1].links || []).length - (b[1].links || []).length || ((b[1].meta && b[1].meta.pinned) ? 1 : 0) - ((a[1].meta && a[1].meta.pinned) ? 1 : 0) || String(a[0]).localeCompare(b[0])).slice(0, Math.max(1, Math.min(30, limit)))
    .map(([id, d]) => ({ id, title: d.title, type: d.type, notes: String(d.notes || '').slice(0, 300), tags: (d.meta && d.meta.tags) || [], links: (d.links || []).length }));
}

async function main() {
  // on the learner's PC the credentials live in %LOCALAPPDATA%/learning-galaxy/mirror.env (never committed); in GitHub Actions they are already in the environment
  if (!process.env.SUPABASE_URL) { const f = join(process.env.LOCALAPPDATA || join(process.env.HOME || '.', '.config'), 'learning-galaxy', 'mirror.env'); if (existsSync(f)) for (const line of readFileSync(f, 'utf8').split(/\r?\n/)) { const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ''); } }
  const { SUPABASE_URL, SUPABASE_SERVICE_KEY } = process.env; if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) { console.error('Set SUPABASE_URL and SUPABASE_SERVICE_KEY.'); process.exit(2); }
  const base = SUPABASE_URL.replace(/\/+$/, ''), H = { apikey: SUPABASE_SERVICE_KEY, authorization: 'Bearer ' + SUPABASE_SERVICE_KEY, 'content-type': 'application/json' };
  const req = async (url, o = {}) => { const r = await fetch(url, { ...o, headers: { ...H, ...(o.headers || {}) } }); if (!r.ok) { console.error('HTTP ' + r.status); process.exit(1); } const t = await r.text(); return t ? JSON.parse(t) : null; };
  let uid = process.env.LG_USER_ID; if (!uid) { const u = ((await req(base + '/auth/v1/admin/users?per_page=50')) || {}).users || []; if (u.length !== 1) { console.error(u.length ? 'Several users: set LG_USER_ID.' : 'No user yet.'); process.exit(2); } uid = u[0].id; }
  const q = 'user_id=eq.' + encodeURIComponent(uid), [cmd, a, b] = process.argv.slice(2);
  const loadAll = async () => Object.fromEntries((await req(`${base}/rest/v1/lg_docs?${q}&col=eq.knowledge&deleted=is.false&select=path,data&limit=10000`)).map((r) => [r.path.split('/')[1], r.data]));
  const save = (id, doc) => req(`${base}/rest/v1/lg_docs?on_conflict=user_id,path`, { method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify([{ user_id: uid, path: 'knowledge/' + id, col: 'knowledge', data: { ...doc, updated: new Date().toISOString() }, updated: Date.now(), deleted: false }]) });
  if (cmd === 'list') { console.log(JSON.stringify(pickItems(await loadAll(), { limit: Number(a) || 12, scope: process.env.SCOPE || 'all' }), null, 1)); return; }
  if (cmd === 'attach' || cmd === 'skip') {
    if (!/^[A-Za-z0-9_\-.~:@+]{1,200}$/.test(a || '')) { console.error('bad item id'); process.exit(2); }
    const cur = (await req(`${base}/rest/v1/lg_docs?${q}&path=eq.${encodeURIComponent('knowledge/' + a)}&deleted=is.false&select=data`))[0]; if (!cur) { console.error('no such Atlas item (nothing is ever created here)'); process.exit(1); }
    let res = []; if (cmd === 'attach') { try { res = JSON.parse(b === '-' ? readFileSync(0, 'utf8') : readFileSync(b, 'utf8')); } catch { console.error('resources must be a JSON array [{url,label,why}]'); process.exit(2); } }
    const out = applyResearch(cur.data, res); await save(a, out.doc); console.log(JSON.stringify({ id: a, added: out.added.length, skipped: out.skipped })); return;
  }
  if (cmd === 'enrich') {
    const upgrade = process.argv.includes('--upgrade'), docs = await loadAll(), plan = planEnrich(docs, { limit: Number(a) || 25, upgrade }), got = new Map(), stats = { planned: plan.length, captions: 0, 'auto captions': 0, description: 0, none: 0, failed: 0 };
    for (const p of plan) { if (got.has(p.vid)) continue; try { const r = await fetchYoutubeText(p.url); got.set(p.vid, r); stats[r.textKind === 'captions' || r.textKind === 'auto captions' || r.textKind === 'description' ? r.textKind : 'none']++; } catch (e) { stats.failed++; console.error('skip ' + p.vid + ': ' + e.message); } await new Promise((r) => setTimeout(r, 1200)); }
    let docsChanged = 0; for (const id of [...new Set(plan.map((p) => p.id))]) { const out = applyText(docs[id], [...got.values()], { upgrade }); if (out.changed) { await save(id, out.doc); docsChanged++; } }
    console.log(JSON.stringify({ ...stats, itemsUpdated: docsChanged })); return;
  }
  console.error('usage: list [limit] | attach <id> <file|-> | enrich [limit] | skip <id>'); process.exit(2);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
