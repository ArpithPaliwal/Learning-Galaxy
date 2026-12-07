/* Learning Galaxy — Saved websites (pure logic, no DOM, no network).
 *  Paste or share any web page and it becomes ONE Atlas item under "Saved websites": the page is read (title, description, readable text),
 *  described (by the user's AI, by an assistant, or automatically from the page itself), classified into the user's categories, tagged,
 *  and stored so that search finds it by words, by tags, by category and by what the page says.
 *  Why an Atlas item and not a new collection: sync, search (words + meaning), tiles/graph, categories, export, Notion mirror, Jarvis and
 *  every headless agent already work on Atlas items, so a website is searchable "through anything" with no extra wiring.
 *  The page text lives on the link (`desc`, `text`, `tk:'page'`), exactly like a YouTube video's transcript: searched, never sent to Notion.
 *  Works in the browser (window.LGSites) and in Node (tests, the Netlify function, headless tools). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./lg-knowledge-core.js'));
  else root.LGSites = factory(root.LGKCore);
})(typeof self !== 'undefined' ? self : this, function (K) {
  'use strict';

  const KINDS = ['Article', 'Docs', 'Repository', 'Paper', 'Tool', 'Course', 'News', 'Blog', 'Dataset', 'Reference', 'Other'];
  const SITES_AREA = 'k-sites';
  const SEP = '\n\n— MY NOTES —\n';
  const str = (v, max = 4000) => (typeof v === 'string' ? v : v == null ? '' : String(v)).trim().slice(0, max);
  const tagOf = (t) => String(t || '').toLowerCase().replace(/^#+/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);
  const STOP = new Set('the and for with from this that your you are was were have has will can not but all any our out how what why when who its into about more most than then them they their there these those over under also just like new use used using one two get got make made way best top free online site page home welcome official page blog post guide'.split(' '));

  /* ---------------------------------------------------------------- urls */
  const TRACK = /^(utm_|fbclid$|gclid$|dclid$|msclkid$|mc_cid$|mc_eid$|igshid$|igsh$|yclid$|_hsenc$|_hsmi$|mkt_tok$|ref_src$|ref_url$|spm$|si$)/i;
  /** True for localhost, loopback, private, link-local and internal names/addresses (literal hosts only; DNS is checked where it is available). */
  function isPrivateHost(hostname) {
    const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
    if (!h) return true;
    if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.internal') || h.endsWith('.local') || h.endsWith('.lan') || h.endsWith('.home') || !h.includes('.') && !h.includes(':')) return true;
    if (h.includes(':')) return h === '::1' || h === '::' || /^f[cd]/.test(h) || /^fe[89ab]/.test(h) || h.startsWith('::ffff:') || h.startsWith('0:');
    const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
    if (m) { const a = +m[1], b = +m[2]; return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224; }
    if (/^\d+$/.test(h) || /^0x[0-9a-f]+$/i.test(h)) return true; // numeric/hex host tricks
    return false;
  }
  /** A clean, canonical http(s) URL, or null. Adds https:// to a bare domain, drops the #fragment and tracking parameters, refuses credentials and private hosts. */
  function normalizeUrl(input) {
    let s = String(input || '').trim().replace(/^[<("'\s]+|[>)"'.,;\s]+$/g, ''); if (!s || /\s/.test(s)) return null;
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) { if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[^/]+:\d+(\/|$)/.test(s)) return null; if (!/^[\w-]+(\.[\w-]+)+(:\d+)?([/?#]|$)/.test(s)) return null; s = 'https://' + s; }
    let u; try { u = new URL(s); } catch (e) { return null; }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.username || u.password || isPrivateHost(u.hostname)) return null;
    u.hash = ''; for (const k of [...u.searchParams.keys()]) if (TRACK.test(k)) u.searchParams.delete(k);
    let out = u.toString(); if (u.pathname === '/' && !u.search) out = out.replace(/\/$/, ''); else out = out.replace(/\/+(\?|$)/, '$1');
    return out.length <= 1500 ? out : null;
  }
  /** Identity of a page for de-duplication: host without www + path without trailing slash + sorted query. http/https and www are the same site. */
  function siteKey(url) { try { const u = new URL(url); const q = [...u.searchParams.entries()].filter(([k]) => !TRACK.test(k)).sort((a, b) => (a[0] + a[1] < b[0] + b[1] ? -1 : 1)).map(([k, v]) => k + '=' + v).join('&'); return u.hostname.toLowerCase().replace(/^www\./, '') + u.pathname.replace(/\/+$/, '') + (q ? '?' + q : ''); } catch (e) { return String(url || ''); } }
  const fnv = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(36).padStart(7, '0'); };
  const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return ''; } };
  /** Stable item id: pasting the same page twice (any tracking junk, http/https, www) maps to the same item. */
  const siteId = (url) => ('k-site-' + K.slug(hostOf(url)).slice(0, 20) + '-' + fnv(siteKey(url))).slice(0, 80);

  /** Anything pasted/shared: the first plain web page link in it (YouTube, Instagram, Vimeo, X, TikTok have their own handlers). pure = the text is basically just the link. */
  function classifyPaste(text) {
    const t = String(text || ''), urls = K.urlsIn(t), rest = t.replace(/\S*https?:\/\/\S+/g, ' ').replace(/\s+/g, ' ').trim().length;
    if (!urls.length) { const bare = normalizeUrl(t); return bare && K.linkKind(bare).kind === 'web' && t.trim().split(/\s+/).length === 1 ? { kind: 'site', url: bare, pure: true } : null; }
    if (urls.some((u) => ['youtube', 'playlist', 'instagram'].includes(K.linkKind(u).kind))) return null; // handled by the reels/video capture
    for (const u of urls) { if (K.linkKind(u).kind !== 'web') continue; const n = normalizeUrl(u); if (n) return { kind: 'site', url: n, pure: urls.length === 1 && rest <= 160 }; }
    return null;
  }

  /* ---------------------------------------------------------------- reading a page (pure HTML → fields) */
  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', copy: '©', middot: '·', bull: '•', laquo: '«', raquo: '»', trade: '™', reg: '®', euro: '€', pound: '£', times: '×' };
  const decode = (s) => String(s || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => { if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1); try { return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' '; } catch (x) { return ' '; } } return ENT[e.toLowerCase()] != null ? ENT[e.toLowerCase()] : m; });
  const clean = (s) => decode(String(s || '').replace(/<[^>]*>/g, ' ')).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u200b-\u200f\u2028\u2029\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  function attrs(tag) { const o = {}; tag.replace(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g, (m, k, a, b, c) => { o[k.toLowerCase()] = decode(a != null ? a : b != null ? b : c); return m; }); return o; }
  const abs = (href, base) => { if (!String(href || '').trim()) return ''; try { const u = new URL(decode(href), base); return /^https?:$/.test(u.protocol) ? u.toString() : ''; } catch (e) { return ''; } };
  const THIN_RE = /(enable javascript|javascript is (required|disabled)|please enable|checking your browser|just a moment|captcha|access denied|are you a (human|robot)|verify you are|attention required|403 forbidden|not a robot)/i;

  /** Read an HTML page. Returns {url, title, description, siteName, image, favicon, lang, canonical, author, published, keywords[], headings[], text, thin}. Never throws. */
  function extractPage(html, url) {
    const src = String(html || '').slice(0, 900000), host = hostOf(url);
    const metas = {}; src.replace(/<meta\b[^>]*>/gi, (tag) => { const a = attrs(tag), k = (a.property || a.name || a.itemprop || '').toLowerCase(); if (k && a.content != null && metas[k] == null) metas[k] = a.content; return tag; });
    const links = []; src.replace(/<link\b[^>]*>/gi, (tag) => { links.push(attrs(tag)); return tag; });
    const rel = (re) => links.find((l) => l.href && re.test(String(l.rel || '').toLowerCase()));
    const mTitle = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(src);
    const ld = []; src.replace(/<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi, (m, j) => { try { const v = JSON.parse(j.trim()); (Array.isArray(v) ? v : v && v['@graph'] ? v['@graph'] : [v]).forEach((x) => { if (x && typeof x === 'object') ld.push(x); }); } catch (e) { /* bad JSON-LD is common */ } return m; });
    const ldv = (k) => { for (const x of ld) if (x[k] && (typeof x[k] === 'string' || Array.isArray(x[k]))) return Array.isArray(x[k]) ? x[k].filter((y) => typeof y === 'string').join(', ') : x[k]; return ''; };
    let body = src.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|svg|template|iframe|canvas|select|button|head)\b[\s\S]*?<\/\1>/gi, ' ');
    const pick = (tag) => { const re = new RegExp('<' + tag + '\\b[^>]*>([\\s\\S]*?)<\\/' + tag + '>', 'gi'); let best = '', m; while ((m = re.exec(body))) if (m[1].length > best.length) best = m[1]; return best; };
    const main = pick('article').length > 400 ? pick('article') : pick('main').length > 400 ? pick('main') : body;
    const stripped = main.replace(/<(nav|footer|aside|form|dialog)\b[\s\S]*?<\/\1>/gi, ' ');
    const headings = []; stripped.replace(/<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (m, n, h) => { const t = clean(h); if (t.length >= 3 && t.length <= 140 && !headings.includes(t)) headings.push(t); return m; });
    const paras = stripped.replace(/<\/?(p|div|section|li|tr|br|h[1-6]|blockquote|pre|ul|ol|table|article|figure|figcaption|dd|dt)\b[^>]*>/gi, '\n').split('\n').map(clean).filter((l) => l.length >= 30 || (l.length >= 3 && headings.includes(l)));
    const seen = new Set(), lines = []; for (const l of paras) { if (seen.has(l)) continue; seen.add(l); lines.push(l); }
    const text = lines.join('\n').slice(0, 8000);
    const title = clean(metas['og:title'] || metas['twitter:title'] || (mTitle ? mTitle[1] : '') || ldv('headline') || headings[0] || '').slice(0, 200);
    const description = clean(metas['og:description'] || metas.description || metas['twitter:description'] || ldv('description') || '').slice(0, 800);
    const kw = clean(metas.keywords || metas['article:tag'] || ldv('keywords') || '').split(/[,;|]/).map((x) => x.trim()).filter((x) => x.length >= 2 && x.length <= 40).slice(0, 12);
    const icon = rel(/(^|\s)(shortcut icon|icon|apple-touch-icon)(\s|$)/), canon = rel(/(^|\s)canonical(\s|$)/), lang = (/<html\b[^>]*\blang\s*=\s*["']?([a-zA-Z-]{2,10})/i.exec(src) || [])[1] || '';
    const thin = text.length < 200 && !description || (text.length < 400 && THIN_RE.test(src.slice(0, 6000) + ' ' + title));
    return { url: str(url, 1500), title: title && !THIN_RE.test(title) ? title : '', description: THIN_RE.test(description) ? '' : description, siteName: clean(metas['og:site_name'] || metas['application-name'] || '').slice(0, 80) || host, image: abs(metas['og:image'] || metas['twitter:image'] || '', url), favicon: icon ? abs(icon.href, url) : (host ? 'https://' + host + '/favicon.ico' : ''), lang: lang.toLowerCase(), canonical: canon ? abs(canon.href, url) : '', author: clean(metas.author || metas['article:author'] || ldv('author') || '').slice(0, 80), published: str(metas['article:published_time'] || metas.date || ldv('datePublished') || '', 40), keywords: kw, headings: headings.slice(0, 14), text, thin: !!thin };
  }

  /* ---------------------------------------------------------------- describing without an AI (extractive, honest) */
  const sentences = (t) => String(t || '').replace(/\s+/g, ' ').match(/[^.!?]+[.!?]+(?=\s|$)|[^.!?]+$/g) || [];
  function extractiveSummary(page, max = 420) {
    const p = page || {}, d = String(p.description || '').trim(), heads = new Set(p.headings || []);
    let out = d.length >= 90 ? d : d;
    if (out.length < 140) { for (const line of String(p.text || '').split('\n')) { const t = line.trim(); if (t.length < 60 || heads.has(t) || out.includes(t.slice(0, 40))) continue; const s = sentences(t).slice(0, 2).join(' ').trim(); out = (out ? out + ' ' : '') + (s.length >= 40 ? s : t.slice(0, 260)); if (out.length >= 160) break; } }
    out = out.trim(); if (out.length > max) { const cut = out.slice(0, max), i = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? ')); out = i > 120 ? cut.slice(0, i + 1) : cut.replace(/\s+\S*$/, '') + '…'; }
    return out;
  }
  function guessKind(url, page) {
    const u = String(url || '').toLowerCase(), h = hostOf(u), t = ((page && (page.title + ' ' + page.description)) || '').toLowerCase();
    if (/(^|\.)(github|gitlab|bitbucket|codeberg)\.(com|org)$/.test(h) || /huggingface\.co\/[^/]+\/[^/]+$/.test(u.replace(/^https?:\/\//, ''))) return 'Repository';
    if (/arxiv\.org|openreview\.net|semanticscholar|aclanthology|doi\.org|\.pdf($|\?)|paperswithcode|biorxiv|ssrn\.com/.test(u)) return 'Paper';
    if (/(^|\.)(docs|developer|developers|learn|api|reference)\./.test(h) || /\/(docs?|documentation|reference|api|guide|guides|manual)(\/|$)/.test(u) || /readthedocs|gitbook\.io/.test(h)) return 'Docs';
    if (/coursera|udemy|edx\.org|udacity|fast\.ai|deeplearning\.ai|khanacademy|brilliant\.org|pluralsight|freecodecamp/.test(h) || /\b(course|curriculum|syllabus|bootcamp)\b/.test(t)) return 'Course';
    if (/kaggle\.com\/datasets|\bdataset\b/.test(u + ' ' + t)) return 'Dataset';
    if (/medium\.com|substack\.com|dev\.to|hashnode|wordpress|blogspot|ghost\.io|\/blog(\/|$)/.test(u)) return 'Blog';
    if (/news|techcrunch|theverge|wired\.com|reuters|bbc\.|nytimes|bloomberg|venturebeat|arstechnica|hacker-news|ycombinator/.test(h)) return 'News';
    if (/wikipedia\.org|wikimedia|britannica|mdn|w3schools|stackoverflow|stackexchange/.test(h)) return 'Reference';
    if (/\b(app|platform|software|tool|saas|sdk|cli|plugin|extension|playground|open[- ]source)\b/.test(t) || /^(app|play|studio|labs)\./.test(h)) return 'Tool';
    return 'Article';
  }
  function suggestTags(page, url) {
    const p = page || {}, tags = [], add = (t) => { const x = tagOf(t); if (x.length >= 2 && !STOP.has(x) && !tags.includes(x)) tags.push(x); };
    (p.keywords || []).slice(0, 5).forEach(add);
    const words = (String(p.title || '') + ' ' + String(p.description || '') + ' ' + (p.headings || []).slice(0, 6).join(' ')).toLowerCase().match(/[a-z][a-z0-9+#.-]{2,}/g) || [], freq = new Map();
    for (const w of words) { if (STOP.has(w) || w.length < 4) continue; freq.set(w, (freq.get(w) || 0) + 1); }
    [...freq].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 4).forEach(([w]) => add(w));
    return tags.slice(0, 8);
  }

  /* ---------------------------------------------------------------- the AI description (strict JSON, forgiving parser) */
  const FORMAT = `Reply with ONE JSON object only (no markdown fences, no commentary) with exactly these keys:
{
 "title": "clear title for this page (max 90 chars; the page's own title if it is already good)",
 "summary": "2-3 sentences: what this page/site is, and what it is good for",
 "key_points": ["3-6 specific things the page covers, taken from the page text below"],
 "good_for": ["1-3 situations where I would want to come back to this"],
 "category": "one of: {CATEGORIES}",
 "subcategory": "one of: {SUBS}",
 "kind": "one of: ${KINDS.join(', ')}",
 "hashtags": ["4-8 lowercase single words, INCLUDING the broad subject (e.g. ai, python, databases) so a search for that subject finds this page"],
 "confidence": "low | medium | high",
 "access_note": "what you could not verify (e.g. the page text was thin or blocked)"
}
Use ONLY the page text and details supplied. If the page text is missing or thin, say so in access_note and keep the summary short; never invent what the page says.`;
  const DEFAULT_INSTRUCTIONS = `You are filing a web page I saved into my personal learning knowledge base.
- Describe what the page really is, in plain words, so I can find it again by searching any word or subject.
- Be specific (names, techniques, versions) rather than generic. No marketing language.
- Pick the closest existing category and subcategory.`;
  const taxLists = (tax) => { const t = tax && tax.cats ? tax : K.taxonomy(null); return { cats: t.cats.map((c) => c.name), subs: t.cats.flatMap((c) => c.subs.map((s) => `${s.name} (in ${c.name})`)), t }; };
  function describeMessages({ page, url, note, taxonomy, instructions } = {}) {
    const p = page || {}, L = taxLists(taxonomy);
    const ctx = [`URL: ${str(url || p.url, 400)}`, p.title ? `Page title: ${str(p.title, 200)}` : '', p.siteName ? `Site: ${str(p.siteName, 80)}` : '', p.description ? `Meta description: ${str(p.description, 600)}` : '', (p.keywords || []).length ? `Keywords: ${p.keywords.join(', ')}` : '', (p.headings || []).length ? `Headings:\n${p.headings.slice(0, 12).map((h) => '- ' + h).join('\n')}` : '', p.text ? `Page text (start):\n${str(p.text, 3500)}` : 'No readable page text was available.', note ? `What I said about it:\n${str(note, 600)}` : ''].filter(Boolean).join('\n\n');
    return [{ role: 'system', content: 'You file saved web pages into a knowledge base. You answer with strict JSON only.' }, { role: 'user', content: `${str(instructions, 2000) || DEFAULT_INSTRUCTIONS}\n\n=== PAGE ===\n${ctx}\n\n=== ANSWER FORMAT ===\n${FORMAT.replace('{CATEGORIES}', L.cats.join(' | ')).replace('{SUBS}', L.subs.join(' | '))}` }];
  }
  const parseJson = (text) => { let s = String(text || '').trim(); if (!s) return null; s = s.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, ''); const a = s.indexOf('{'), b = s.lastIndexOf('}'); if (a < 0 || b <= a) return null; try { return JSON.parse(s.slice(a, b + 1)); } catch (e) { try { return JSON.parse(s.slice(a, b + 1).replace(/,\s*([}\]])/g, '$1')); } catch (e2) { return null; } } };
  const list = (v, n, max) => (Array.isArray(v) ? v : typeof v === 'string' && v.trim() ? v.split(/\n|;/) : []).map((x) => str(typeof x === 'object' && x ? (x.text || x.point || x.title || '') : x, max).replace(/^[•\-*\s]+/, '')).filter(Boolean).slice(0, n);
  const byName = (tax, name) => { const q = tagOf(name); if (!q) return null; for (const c of tax.cats) { if (tagOf(c.name) === q || c.id === q) return { cat: c, sub: null }; for (const s of c.subs) if (tagOf(s.name) === q || s.id === q || tagOf(s.name.split(/[·(&]/)[0]) === q) return { cat: c, sub: s }; } return null; };
  /** File by words. `text` may be a list, tried in order (most specific first: title, then description…): the first one that matches a real category wins, so "vector database" in a description cannot outvote a title about RAG. */
  function classifyWords(text, tax) { const t = tax && tax.cats ? tax : K.taxonomy(null); let best = { category: 'c-other', subcategory: '' }; for (const x of [].concat(text)) { if (!String(x || '').trim()) continue; const probe = K.makeItem({ title: String(x) }, { now: 1 }), c = K.classify([probe], probe, t), cat = t.cats.find((y) => y.name === c.catName); if (cat && cat.id !== 'c-other') return { category: cat.id, subcategory: c.sub || '' }; if (cat) best = { category: cat.id, subcategory: c.sub || '' }; } return best; }
  /** Validate/normalise a model answer. Always returns {ok, result, problems}; an unknown category falls back to the word classifier. */
  function parseDescription(text, opts = {}) {
    const tax = opts.taxonomy && opts.taxonomy.cats ? opts.taxonomy : K.taxonomy(null), raw = typeof text === 'object' && text ? text : parseJson(text), problems = [];
    if (!raw || typeof raw !== 'object') return { ok: false, result: null, problems: ['The answer was not valid JSON.'] };
    const out = { title: str(raw.title, 140), summary: str(raw.summary || raw.description, 1200), keyPoints: list(raw.key_points || raw.keyPoints || raw.takeaways, 8, 300), goodFor: list(raw.good_for || raw.goodFor || raw.use_cases, 4, 240), category: '', subcategory: '', kind: KINDS.find((k) => k.toLowerCase() === String(raw.kind).toLowerCase()) || '', hashtags: [], confidence: ['low', 'medium', 'high'].includes(String(raw.confidence).toLowerCase()) ? String(raw.confidence).toLowerCase() : 'low', accessNote: str(raw.access_note || raw.accessNote, 400) };
    if (!out.summary && !out.keyPoints.length) problems.push('No summary in the answer.');
    const hit = byName(tax, raw.subcategory) || byName(tax, raw.category);
    if (hit) { out.category = hit.cat.id; out.subcategory = hit.sub ? hit.sub.id : ''; if (!hit.sub) { const c2 = byName(tax, raw.subcategory); if (c2 && c2.sub) out.subcategory = c2.sub.id; } }
    else { const g = classifyWords([out.title, out.summary, out.title + ' ' + out.summary + ' ' + out.keyPoints.join(' ')], tax); out.category = g.category; out.subcategory = g.subcategory; problems.push('Category was not recognised; guessed from the words.'); }
    out.hashtags = [...new Set((Array.isArray(raw.hashtags) ? raw.hashtags : typeof raw.hashtags === 'string' ? raw.hashtags.split(/[\s,]+/) : []).map(tagOf).filter((t) => t.length >= 2))].slice(0, 10);
    return { ok: !problems.some((p) => /valid JSON|No summary/.test(p)), result: out, problems };
  }
  /** The no-AI answer: the page's own description (extractive), its headings as key points, a word-based category, honest about it. */
  function fallbackResult(page, url, taxonomy) {
    const p = page || {}, summary = extractiveSummary(p), g = classifyWords([p.title, (p.headings || []).slice(0, 4).join(' '), p.description, [p.title, p.description, (p.headings || []).join(' ')].join(' ')], taxonomy);
    return { title: str(p.title, 140) || hostOf(url) || 'Website', summary, keyPoints: (p.headings || []).filter((h) => h !== p.title).slice(0, 5), goodFor: [], category: g.category, subcategory: g.subcategory, kind: guessKind(url, p), hashtags: suggestTags(p, url), confidence: 'low', accessNote: p.thin ? 'The page text was thin or blocked, so this description is minimal.' : 'Described automatically from the page itself, not by an AI.', engine: 'auto' };
  }

  /* ---------------------------------------------------------------- → Atlas */
  const ENGINE_TEXT = { ai: 'described by an AI model from the page text', assistant: 'described by an assistant that read the page', auto: 'described automatically from the page itself (extractive)', manual: 'written by hand' };
  const splitNotes = (notes) => { const i = String(notes || '').indexOf(SEP); return i < 0 ? { auto: String(notes || ''), mine: '' } : { auto: notes.slice(0, i), mine: notes.slice(i + SEP.length) }; };
  function catLabel(items, tax, r) { const t = tax && tax.cats ? tax : K.taxonomy(null), c = t.cats.find((x) => x.id === r.category), s = c && c.subs.find((x) => x.id === r.subcategory); return c ? c.name + (s ? ' › ' + s.name : '') : ''; }
  function buildNotes(site, r, tax, mine) {
    const p = site.page || {}, topic = catLabel(null, tax, r), eng = r.engine || site.engine || 'auto';
    const auto = [r.summary, r.keyPoints && r.keyPoints.length ? 'KEY POINTS\n' + r.keyPoints.map((x) => '• ' + x).join('\n') : '', r.goodFor && r.goodFor.length ? 'GOOD FOR\n' + r.goodFor.map((x) => '• ' + x).join('\n') : '',
      `TOPIC: ${[topic, r.kind].filter(Boolean).join(' · ')}\nSITE: ${p.siteName || hostOf(site.url)}${p.author ? ' · ' + p.author : ''}${p.published ? ' · ' + String(p.published).slice(0, 10) : ''}`, r.accessNote ? 'NOTE: ' + r.accessNote : '', `Source: saved website · ${ENGINE_TEXT[eng] || ENGINE_TEXT.auto}.`].filter(Boolean).join('\n\n');
    return mine ? auto + SEP + mine : auto;
  }
  const linkOf = (site, r) => { const p = site.page || {}; return Object.assign({ label: str(r.title || p.title, 200) || hostOf(site.url), url: site.url }, p.description ? { desc: str(p.description, 800) } : {}, p.text ? { text: str(p.text, 8000), tk: 'page' } : {}); };
  function tagsOf(r, extra) { return [...new Set(['website', tagOf(r.kind), ...(r.hashtags || []), ...(extra || [])].map(tagOf).filter((t) => t.length >= 2))].slice(0, 14); }
  /** What "save this website" writes: one resource item under "Saved websites" (stable id: saving twice never duplicates). Pure. site = {url, page, engine, note}. */
  function toAtlasPlan(site, result, items, opts = {}) {
    const all = items || [], now = opts.now || Date.now(), id = siteId(site.url), r = Object.assign({}, result, opts.edits || {}), tax = opts.taxonomy;
    const dup = all.find((i) => i.id === id || (i.links || []).some((l) => siteKey(l.url) === siteKey(site.url) && i.extra && i.extra.siteUrl));
    if (dup) return { create: [], exists: true, id: dup.id, existingTitle: dup.title };
    const create = [], p = site.page || {};
    if (!all.some((i) => i.id === SITES_AREA)) create.push(K.makeItem({ id: SITES_AREA, title: 'Saved websites', type: 'area', notes: 'Web pages you saved into Galaxy. Each one is described, filed in a category, tagged, and searchable by what the page says.', meta: { status: 'active', tags: ['website'] } }, { now }));
    const domain = r.subcategory || (r.category && r.category !== 'c-other' ? r.category : '');
    const item = K.makeItem({ id, title: str(r.title || p.title, 300) || hostOf(site.url), type: 'resource', parent: SITES_AREA, order: all.filter((i) => i.parent === SITES_AREA).length, notes: buildNotes(site, r, tax, str(site.note, 2000)), links: [linkOf(site, r)], siteUrl: site.url, siteHost: hostOf(site.url), siteSaved: new Date(now).toISOString(), meta: { status: 'idea', progress: 0, tags: tagsOf(r, opts.tags), domain } }, { now });
    create.push(item);
    return { create, exists: false, id, title: item.title, tags: item.meta.tags, domain, notes: item.notes, category: catLabel(all, tax, r) };
  }
  /** Re-describe an existing website item: replaces the generated part of the notes and the page text, keeps "MY NOTES", user tags and everything else. Returns a patch for the item. */
  function toRefreshPatch(item, site, result, opts = {}) {
    const r = Object.assign({}, result, opts.edits || {}), mine = splitNotes(item.notes).mine, tax = opts.taxonomy;
    const keepTags = (item.meta.tags || []).filter((t) => !['website'].includes(t));
    const link0 = item.links[0] && siteKey(item.links[0].url) === siteKey(site.url) ? item.links[0] : null, newLink = linkOf(site, r);
    const links = link0 ? [Object.assign({}, link0, { desc: newLink.desc || link0.desc, text: newLink.text || link0.text, tk: newLink.tk || link0.tk }), ...item.links.slice(1)] : [newLink, ...item.links];
    const domain = r.subcategory || (r.category && r.category !== 'c-other' ? r.category : item.meta.domain || '');
    return { title: item.title && !/^Untitled$/.test(item.title) && opts.keepTitle !== false ? item.title : (str(r.title || (site.page || {}).title, 300) || item.title), notes: buildNotes(site, r, tax, mine), links, meta: Object.assign({}, item.meta, { tags: [...new Set([...tagsOf(r), ...keepTags])].slice(0, 20), domain }) };
  }
  /** A website item = a resource under "Saved websites" (or any item with a page-text link saved from a website). */
  const isSite = (it) => !!(it && (it.id.startsWith('k-site-') || (it.extra && it.extra.siteUrl)));
  /** Search only saved websites: words (title, notes, tags, page text) first, then everything else the Atlas search finds. */
  function searchSites(items, q, opts = {}) { const sites = (items || []).filter(isSite); if (!String(q || '').trim()) return sites.map((i) => ({ id: i.id, score: 0, snippet: '' })); return K.search(sites, q, opts); }

  return { KINDS, SITES_AREA, SEP, normalizeUrl, siteKey, siteId, hostOf, isPrivateHost, classifyPaste, extractPage, extractiveSummary, guessKind, suggestTags, describeMessages, parseDescription, parseJson, fallbackResult, classifyWords, toAtlasPlan, toRefreshPatch, buildNotes, splitNotes, isSite, searchSites, DEFAULT_INSTRUCTIONS, FORMAT, tagOf, decode };
});
