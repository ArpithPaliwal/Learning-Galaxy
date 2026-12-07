// Netlify Function (v2): reads ONE public web page for the "Saved websites" feature (browsers cannot read other sites: CORS).
// GET /api/site-proxy?u=<url>  ->  { ok:true, page:{title,description,text,...} } | { ok:false, error }
// SSRF-safe (public hosts only, every redirect and resolved address re-checked, size/time limits): see scripts/lib/site-fetch.mjs.
// Sends no cookies or credentials, stores nothing, never logs URLs.

import { fetchPage } from '../../scripts/lib/site-fetch.mjs';

export const config = { path: '/api/site-proxy' };

const hits = new Map<string, { n: number; t: number }>();
const limited = (ip: string): boolean => {
  const now = Date.now(), h = hits.get(ip);
  if (!h || now - h.t > 60_000) { hits.set(ip, { n: 1, t: now }); if (hits.size > 500) hits.clear(); return false; }
  return ++h.n > 30;
};
const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });

export default async (req: Request): Promise<Response> => {
  if (req.method !== 'GET') return json(405, { ok: false, error: 'GET only' });
  const ip = (req.headers.get('x-nf-client-connection-ip') || req.headers.get('x-forwarded-for') || 'unknown').split(',')[0].trim();
  if (limited(ip)) return json(429, { ok: false, error: 'Too many pages at once; wait a minute.' });
  const u = new URL(req.url).searchParams.get('u') || '';
  if (!u || u.length > 1500) return json(400, { ok: false, error: 'Missing page address.' });
  const r = await fetchPage(u);
  return json(r.ok ? 200 : 422, r.ok ? { ok: true, page: r.page, finalUrl: r.finalUrl } : { ok: false, error: r.error, code: r.code });
};
