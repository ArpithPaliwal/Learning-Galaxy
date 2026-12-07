#!/usr/bin/env node
// One-way mirror of the Atlas (cloud collection `knowledge`) into Notion. Runs in GitHub Actions
// (.github/workflows/notion-mirror.yml: every 15 minutes, on demand from the app, and manually), or locally.
// Learning Galaxy is the source of truth; nothing is read back from Notion. Secrets come from the environment only
// (GitHub Actions secrets) and are never printed:
//   SUPABASE_URL, SUPABASE_SERVICE_KEY   same secrets the cloud job already uses
//   NOTION_TOKEN                         Notion internal-integration secret (the Book page must be shared with it)
//   (also keeps the readable layer in the Galaxy hub up to date: Books > chapters, Index, Export guide: see scripts/lib/notion-books.mjs)
//   LG_USER_ID (optional) · NOTION_BOOK_PAGE_ID (optional) · NOTION_SECTION_TITLE (optional) · MODE=dry|sync (default sync)
// The outcome (counts, time, link or error) is written to the cloud doc `meta/notionSync`, which the Atlas tab shows as a badge.
import { fileURLToPath } from 'node:url';
import core from '../app/lg-knowledge-core.js';
import { createNotion, mirror } from './lib/notion-mirror.mjs';

export async function run({ env = process.env, fetchImpl = fetch, log = console.log, sleep } = {}) {
  const need = ['SUPABASE_URL', 'SUPABASE_SERVICE_KEY', 'NOTION_TOKEN'].filter((k) => !env[k]);
  if (need.length) { log('Missing environment: ' + need.join(', ')); return { ok: false, code: 2 }; }
  const base = env.SUPABASE_URL.replace(/\/+$/, '');
  const H = { apikey: env.SUPABASE_SERVICE_KEY, authorization: 'Bearer ' + env.SUPABASE_SERVICE_KEY, 'content-type': 'application/json' };
  const sb = async (path, opts = {}) => { const r = await fetchImpl(base + path, { ...opts, headers: { ...H, ...(opts.headers || {}) } }); if (!r.ok) throw new Error('Supabase HTTP ' + r.status); const t = await r.text(); return t ? JSON.parse(t) : null; };

  let uid = env.LG_USER_ID;
  if (!uid) {
    const users = (await sb('/auth/v1/admin/users?per_page=50') || {}).users || [];
    if (users.length !== 1) { log(users.length ? 'Several users exist: set LG_USER_ID.' : 'No user yet.'); return { ok: false, code: 2 }; }
    uid = users[0].id;
  }
  const q = 'user_id=eq.' + encodeURIComponent(uid);
  const mode = env.MODE === 'dry' ? 'dry' : 'sync';
  const status = { at: new Date().toISOString(), ok: false, mode };
  // Quiet by design: when nothing changed and the last recorded run was fine and recent, don't rewrite the status doc (it would sync to every device).
  const prev = await sb(`/rest/v1/lg_docs?${q}&path=eq.meta/notionSync&select=data`).then((r) => (r && r[0] && r[0].data) || null).catch(() => null);
  const quiet = () => { const c = status.counts || {}; return status.ok && !(c.create || c.update || c.archive || c.pages) && prev && prev.ok && Date.now() - Date.parse(prev.at) < 6 * 3600e3; };
  const save = async () => { if (mode === 'sync' && !quiet()) await sb('/rest/v1/lg_docs?on_conflict=user_id,path', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify([{ user_id: uid, path: 'meta/notionSync', col: 'meta', data: { ...status, updated: new Date().toISOString() }, updated: Date.now(), deleted: false }]) }); };
  try {
    const rows = await sb(`/rest/v1/lg_docs?${q}&col=eq.knowledge&deleted=eq.false&select=path,data,updated&limit=10000`);
    const items = rows.filter((r) => r.data).map((r) => core.normalize({ ...r.data, updated: r.data.updated ?? r.updated }, r.path.split('/')[1]));
    items.taxonomy = await sb(`/rest/v1/lg_docs?${q}&path=eq.meta/atlasTaxonomy&deleted=eq.false&select=data`).then((r) => (r && r[0] && r[0].data) || null).catch(() => null);
    const notion = createNotion(env.NOTION_TOKEN, fetchImpl, sleep ? { sleep } : {});
    const tot = { create: 0, update: 0, archive: 0, unchanged: 0, pages: 0 }; let out, rounds = 0;
    const maxOps = Number(env.MIRROR_MAX_OPS) || 25;
    do {
      out = await mirror({ items, notion, bookId: env.NOTION_BOOK_PAGE_ID, mode, maxOps, deadlineMs: 120000, sectionTitle: env.NOTION_SECTION_TITLE || undefined });
      for (const k of ['create', 'update', 'archive']) tot[k] += out.counts[k]; tot.pages += out.pages || 0; tot.unchanged = out.counts.unchanged; rounds++;
    } while (mode === 'sync' && out.remaining > 0 && rounds < 60);
    Object.assign(status, { ok: out.remaining === 0 || mode === 'dry', counts: mode === 'dry' ? out.counts : tot, remaining: out.remaining, items: items.length, url: out.url || undefined, rounds });
    if (!status.ok) status.error = 'stopped before everything was mirrored; the next run continues';
    await save();
    log(`Notion mirror ${mode}: ${items.length} items · ${status.counts.create} created · ${status.counts.update} updated · ${status.counts.archive} archived · ${status.counts.pages || 0} book pages written · ${status.counts.unchanged} unchanged · ${out.remaining} left`);
    return { ok: status.ok, code: status.ok ? 0 : 1, status };
  } catch (e) {
    status.error = String(e && e.message || e).replace(/secret_[A-Za-z0-9]+|ntn_[A-Za-z0-9]+|eyJ[A-Za-z0-9._-]+/g, '***').slice(0, 300);
    try { await save(); } catch { /* the original error matters more */ }
    log('Notion mirror failed: ' + status.error);
    return { ok: false, code: 1, status };
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const r = await run();
  process.exit(r.code || 0);
}
