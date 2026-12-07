// Fetch ONE public web page safely and read it (title, description, text). Used by the Netlify function /api/site-proxy (the browser cannot read
// other sites: CORS) and by the headless tools (Hermes, Claude Code, MCP). Static ESM imports only, so a bundler can include it.
//
// Safety (this fetches arbitrary URLs on someone's behalf, so SSRF is the main risk):
//  - http/https only, no credentials in the URL, no localhost / private / link-local / carrier-grade NAT / multicast hosts or addresses;
//  - the host is resolved and EVERY address must be public before connecting; redirects are followed by hand (max 4) and re-checked each hop;
//  - 12 s total, 900 KB max, HTML / text / PDF only, no cookies, no authorization headers are ever sent.
import dns from 'node:dns';
import S from '../../app/lg-sites-core.js';

export const MAX_BYTES = 900 * 1024;
export const UA = 'Mozilla/5.0 (compatible; LearningGalaxy/1.0; +https://learning-galaxy-arpit.netlify.app) personal-knowledge-base';

/** True for a private/loopback/link-local/multicast IP literal (v4 or v6, including ::ffff:a.b.c.d). */
export function isPrivateAddress(ip) {
  let a = String(ip || '').toLowerCase().replace(/^\[|\]$/g, '');
  const m6 = a.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/); if (m6) a = m6[1];
  if (/^\d+\.\d+\.\d+\.\d+$/.test(a)) return S.isPrivateHost(a);
  if (a.includes(':')) return a === '::1' || a === '::' || /^f[cd]/.test(a) || /^fe[89ab]/.test(a) || /^ff/.test(a) || a.startsWith('0:') || a.startsWith('64:ff9b') || a.startsWith('2001:db8');
  return true; // not an IP at all: refuse
}

async function readLimited(res, max) {
  if (!res.body || !res.body.getReader) { const t = await res.text(); return new TextEncoder().encode(t.slice(0, max)); }
  const reader = res.body.getReader(), chunks = []; let n = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); n += value.length; if (n >= max) { try { await reader.cancel(); } catch { /* already closed */ } break; } }
  const out = new Uint8Array(Math.min(n, max)); let o = 0; for (const c of chunks) { const take = Math.min(c.length, out.length - o); out.set(c.subarray(0, take), o); o += take; if (o >= out.length) break; }
  return out;
}
function decodeBody(bytes, contentType) {
  const head = new TextDecoder('utf-8').decode(bytes.subarray(0, 4096));
  const label = ((/charset=["']?([\w-]+)/i.exec(contentType || '') || [])[1] || (/<meta[^>]+charset=["']?([\w-]+)/i.exec(head) || [])[1] || 'utf-8').toLowerCase();
  try { return new TextDecoder(label).decode(bytes); } catch { return new TextDecoder('utf-8').decode(bytes); }
}

/** Fetch + read a page. Returns {ok:true, page, finalUrl, status, contentType} or {ok:false, error, code, status?}. Never throws. */
export async function fetchPage(url, { fetchImpl = fetch, lookup = dns.promises.lookup, timeoutMs = 12000, maxBytes = MAX_BYTES, maxRedirects = 4 } = {}) {
  let cur = S.normalizeUrl(url); if (!cur) return { ok: false, code: 'bad_url', error: 'That is not a public http(s) web address.' };
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const u = new URL(cur);
      if (S.isPrivateHost(u.hostname)) return { ok: false, code: 'blocked', error: 'That address is not public.' };
      let addrs; try { addrs = await lookup(u.hostname, { all: true }); } catch { return { ok: false, code: 'dns', error: 'Could not find that site (DNS lookup failed).' }; }
      if (!addrs || !addrs.length || addrs.some((x) => isPrivateAddress(x.address || x))) return { ok: false, code: 'blocked', error: 'That address is not public.' };
      let res;
      try { res = await fetchImpl(cur, { method: 'GET', redirect: 'manual', signal: ctl.signal, headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml,text/plain;q=0.8,application/pdf;q=0.5,*/*;q=0.1', 'accept-language': 'en;q=0.9,*;q=0.5' } }); }
      catch (e) { return { ok: false, code: ctl.signal.aborted ? 'timeout' : 'network', error: ctl.signal.aborted ? 'The site took too long to answer.' : 'Could not reach the site.' }; }
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        let next; try { next = new URL(res.headers.get('location'), cur).toString(); } catch { return { ok: false, code: 'bad_redirect', error: 'The site redirected somewhere invalid.' }; }
        const n = S.normalizeUrl(next); if (!n) return { ok: false, code: 'blocked', error: 'The site redirected to a non-public address.' }; cur = n; continue;
      }
      const type = String(res.headers.get('content-type') || '').toLowerCase();
      if (res.status >= 400) return { ok: false, code: 'http_' + res.status, status: res.status, error: `The site answered ${res.status}${res.status === 403 || res.status === 429 ? ' (it may block automated readers)' : ''}.` };
      if (/application\/pdf/.test(type)) { const name = decodeURIComponent((new URL(cur).pathname.split('/').pop() || 'document.pdf')).replace(/\.pdf$/i, ''); return { ok: true, status: res.status, finalUrl: cur, contentType: type, page: { url: cur, title: name, description: '', siteName: S.hostOf(cur), image: '', favicon: '', lang: '', canonical: '', author: '', published: '', keywords: [], headings: [], text: '', thin: true, pdf: true } }; }
      if (type && !/(text\/html|application\/xhtml|text\/plain|application\/xml|text\/xml)/.test(type)) return { ok: false, code: 'unsupported', error: `That link is not a web page (${type.split(';')[0]}).` };
      const html = decodeBody(await readLimited(res, maxBytes), type);
      const page = S.extractPage(html, cur);
      return { ok: true, status: res.status, finalUrl: cur, contentType: type, page };
    }
    return { ok: false, code: 'redirects', error: 'Too many redirects.' };
  } catch (e) { return { ok: false, code: 'error', error: 'Could not read that page.' }; }
  finally { clearTimeout(timer); }
}
