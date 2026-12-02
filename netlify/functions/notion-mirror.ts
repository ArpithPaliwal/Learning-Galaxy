// Netlify Function (v2): protected server-side connector that mirrors the Galaxy knowledge atlas into Notion (ONE-WAY, Galaxy → Notion).
// POST /api/notion-mirror   { "mode": "dry" | "sync" }   Authorization: Bearer <Supabase access token of the signed-in Galaxy user>
//
// Secrets live only in Netlify environment variables and are never sent to the browser or committed:
//   NOTION_TOKEN            Notion internal-integration secret (NOTION_API_KEY is accepted too; share the Book page with that integration)
//   NOTION_SECTION_TITLE    optional; defaults to "Galaxy Atlas (mirror)" (use a TRIAL title while testing)
//   NOTION_BOOK_PAGE_ID     optional; the id of "Arpith's Learning Galaxy Book" (otherwise found by title)
//   SUPABASE_URL            https://<ref>.supabase.co          (public)
//   SUPABASE_ANON_KEY       public anon key                     (public by design; row-level security applies)
//   GALAXY_OWNER_ID         the Supabase user id allowed to mirror (required: the endpoint refuses everyone else)
// The function reads the user's own `knowledge` rows from Supabase with THEIR token (so RLS still applies), then writes to Notion.
import { createNotion, mirror } from './_lib/notion-mirror.mjs';
import core from '../../app/lg-knowledge-core.js';

declare const process: { env: Record<string, string | undefined> };
export const config = { path: '/api/notion-mirror' };

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

type Deps = { env: Record<string, string | undefined>; fetch: typeof fetch };

export async function handle(req: Request, deps: Deps): Promise<Response> {
  const { env } = deps; const f = deps.fetch;
  if (req.method !== 'POST') return json(405, { error: 'POST only' });
  const self = (env.URL || '').replace(/\/$/, '');
  const origin = req.headers.get('origin');
  if (self && origin && origin !== self) return json(403, { error: 'forbidden' });

  const bearer = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!bearer) return json(401, { error: 'sign in to Learning Galaxy first' });
  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY || !env.GALAXY_OWNER_ID) return json(503, { error: 'connector is not configured (SUPABASE_URL, SUPABASE_ANON_KEY, GALAXY_OWNER_ID)' });
  const notionToken = env.NOTION_TOKEN || env.NOTION_API_KEY;
  if (!notionToken) return json(503, { error: 'Notion is not connected yet: add NOTION_TOKEN to the site environment' });

  let body: { mode?: string } = {};
  try { body = await req.json(); } catch { /* empty body = dry run */ }
  const mode = body.mode === 'sync' ? 'sync' : 'dry';

  // 1. who is calling? (Supabase validates the JWT; we never trust a client-supplied user id)
  const base = env.SUPABASE_URL.replace(/\/$/, '');
  const who = await f(base + '/auth/v1/user', { headers: { apikey: env.SUPABASE_ANON_KEY, authorization: 'Bearer ' + bearer } });
  if (!who.ok) return json(401, { error: 'session expired — sign in again' });
  const user = (await who.json()) as { id?: string };
  if (!user.id || user.id !== env.GALAXY_OWNER_ID) return json(403, { error: 'this account is not allowed to mirror' });

  // 2. the user's own atlas rows (RLS-protected, read with their token)
  const rows = await f(base + '/rest/v1/lg_docs?select=path,data,updated&col=eq.knowledge&deleted=eq.false&limit=5000', { headers: { apikey: env.SUPABASE_ANON_KEY, authorization: 'Bearer ' + bearer } });
  if (!rows.ok) return json(502, { error: 'could not read the atlas from the cloud' });
  const docs = (await rows.json()) as Array<{ path: string; data: Record<string, unknown> | null; updated: number }>;
  const items = docs.filter((d) => d.data).map((d) => core.normalize({ ...d.data, updated: (d.data as { updated?: unknown }).updated ?? d.updated }, d.path.split('/')[1]));

  // 3. mirror (bounded per call; the caller repeats while `remaining` > 0)
  try {
    const notion = createNotion(notionToken, f);
    // Notion ids of the mirror section are remembered in the caller's own row `meta/notionMirror` (ids only, no secrets)
    const H = { apikey: env.SUPABASE_ANON_KEY, authorization: 'Bearer ' + bearer };
    const cache = {
      async get(title: string) {
        const r = await f(base + '/rest/v1/lg_docs?select=data&path=eq.meta/notionMirror', { headers: H });
        if (!r.ok) return null; const rows = (await r.json()) as Array<{ data?: { sections?: Record<string, unknown> } }>;
        return (rows[0]?.data?.sections?.[title] as { bookId: string; sectionId: string; dbId: string } | undefined) || null;
      },
      async set(title: string, val: { bookId: string; sectionId: string; dbId: string }) {
        const r = await f(base + '/rest/v1/lg_docs?select=data&path=eq.meta/notionMirror', { headers: H });
        const rows = r.ok ? ((await r.json()) as Array<{ data?: { sections?: Record<string, unknown> } }>) : [];
        const sections = { ...(rows[0]?.data?.sections || {}), [title]: val };
        await f(base + '/rest/v1/lg_docs', { method: 'POST', headers: { ...H, 'content-type': 'application/json', prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify([{ path: 'meta/notionMirror', col: 'meta', data: { sections }, updated: Date.now(), deleted: false }]) });
      },
    };
    const out = await mirror({ items, notion, bookId: env.NOTION_BOOK_PAGE_ID, mode, sectionTitle: env.NOTION_SECTION_TITLE || undefined, cache });
    return json(200, out);
  } catch (e) {
    const err = e as { message?: string; status?: number };
    return json(err.status === 424 ? 424 : 502, { error: String(err.message || 'Notion mirror failed').slice(0, 300) });
  }
}

export default async (req: Request): Promise<Response> => handle(req, { env: process.env, fetch });
