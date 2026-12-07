/* Learning Galaxy — Saved websites (UI). Paste / share / type any web page link and it is read, described (by your AI, or automatically from the page),
 * filed in a category, tagged and stored as one Atlas item under "Saved websites"; Library → Websites lists and searches them.
 * Pure logic: lg-sites-core.js (window.LGSites). Page reading happens on the server (/api/site-proxy, SSRF-safe) because browsers cannot read other sites.
 * Everything else (sync, search by words + meaning, tiles, export, Notion, Jarvis, MCP) already works on Atlas items, so nothing extra is wired. */
(function () {
  'use strict';
  const K = window.LGCore, S = window.LGSites, R = window.LGReels, KC = window.LGKCore; if (!K || !S || !KC) return;
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)], esc = K.esc;
  const AT = () => window.LGAtlas, api = () => (AT() && AT().api) || null;
  const AUTO = 'siteAuto', sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, ms = 2500) => { const t0 = Date.now(); for (;;) { const v = fn(); if (v) return v; if (Date.now() - t0 > ms) return null; await sleep(60); } };
  const auto = () => K.LS.get(AUTO, true) !== false;
  const tax = () => (AT() && AT().tax) || KC.taxonomy(null);
  const aiReady = () => { try { if (window.LG && window.LG.ARTIFACT) return !!K.S.sample; const c = window.LG && window.LG.aiCfg && window.LG.aiCfg(); return !!(K.S.sample && c && (c.key || c.noKey)); } catch (e) { return false; } };
  const items = () => [...K.C('knowledge').values()].map((d) => KC.normalize(d, d.id));
  const sites = () => items().filter((i) => S.isSite(i));
  const flat = (it) => { const f = { ...it }; if (f.extra) { Object.assign(f, f.extra); delete f.extra; } return f; };
  const stub = (url) => ({ url, title: '', description: '', siteName: S.hostOf(url), image: '', favicon: '', lang: '', canonical: '', author: '', published: '', keywords: [], headings: [], text: '', thin: true });

  const css = document.createElement('style');
  css.textContent = `
.ws .ws-top{display:grid;gap:10px}
.ws .ws-add{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.ws .ws-add .inp{flex:1 1 260px;min-width:0}
.ws .ws-opt{display:flex;gap:8px;align-items:flex-start;font-size:13px;cursor:pointer;color:var(--fg-2,#b8c0e0)}
.ws .ws-bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:14px 0 10px}.ws .ws-bar .inp{flex:1 1 240px;min-width:0}
.ws .ws-chips{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px}
.ws .ws-chip{border:1px solid var(--line,#2c3350);background:rgb(255 255 255 / .03);color:var(--fg-2,#b8c0e0);border-radius:999px;padding:3px 11px;font:inherit;font-size:12.5px;cursor:pointer}
.ws .ws-chip.on{background:var(--accent,#5ec8ff);color:var(--accent-ink,#04101f);border-color:transparent}.ws .ws-chip small{opacity:.7;margin-left:4px}
.ws .ws-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px}
.ws .ws-card{display:flex;flex-direction:column;gap:7px;padding:13px 14px;border-radius:14px;border:1px solid var(--line,#2c3350);background:rgb(255 255 255 / .03);min-width:0}
.ws .ws-h{display:flex;gap:10px;align-items:flex-start}.ws .ws-ico{width:28px;height:28px;border-radius:8px;flex:none;background:#1a2147 center/20px no-repeat;border:1px solid var(--line,#2c3350)}
.ws .ws-t{font-weight:650;font-size:15px;line-height:1.3;color:var(--fg,#e8ecff);text-decoration:none;overflow-wrap:anywhere}.ws .ws-t:hover{text-decoration:underline}
.ws .ws-m{font-size:12px;color:var(--fg-3,#8d95b5);overflow-wrap:anywhere}
.ws .ws-d{font-size:13.5px;line-height:1.5;color:var(--fg-2,#b8c0e0);display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden}
.ws .ws-tags{display:flex;gap:5px;flex-wrap:wrap}.ws .ws-tags span{font-size:11.5px;color:#aab6ec;background:#1d2552;border-radius:999px;padding:1px 8px}
.ws .ws-snip{font-size:12px;color:#9fd8ff;background:#0f2a3f;border-radius:8px;padding:5px 8px;overflow-wrap:anywhere}
.ws .ws-act{display:flex;gap:6px;flex-wrap:wrap;margin-top:auto;padding-top:4px}
.ws .ws-empty{text-align:center;color:var(--fg-3,#8d95b5);padding:34px 10px}
.wsm label.l{display:block;font-size:12px;color:var(--fg-3,#8d95b5);margin:10px 0 4px;text-transform:uppercase;letter-spacing:.05em}.wsm textarea,.wsm input[type=text],.wsm select{width:100%}
.wsm .ws-note{font-size:12.5px;background:#10301f;border:1px solid #2a7a4a;color:#bff0d3;border-radius:10px;padding:8px 10px;margin:8px 0}.wsm .ws-warn{background:#3a2f12;border-color:#7a6020;color:#ffe3a0}
.wsm .ws-g2{display:grid;grid-template-columns:1fr 1fr;gap:8px}@media(max-width:560px){.wsm .ws-g2{grid-template-columns:1fr}.ws .ws-grid{grid-template-columns:1fr}}`;
  document.head.appendChild(css);

  /* ---------------------------------------------------------------- reading + describing */
  async function readPage(url) {
    try { const r = await fetch('/api/site-proxy?u=' + encodeURIComponent(url), { headers: { accept: 'application/json' } }); if (!r.ok) return { ok: false, error: r.status === 404 ? 'The page reader is only available on the live site.' : 'The page reader answered ' + r.status + '.' }; const j = await r.json(); return j && j.ok ? j : { ok: false, error: (j && j.error) || 'Could not read that page.' }; }
    catch (e) { return { ok: false, error: 'Could not reach the page reader (are you offline?).' }; }
  }
  /** The description: your AI (strict JSON, validated) when a key is set, otherwise (or when it fails) written automatically from the page itself. */
  async function describe(page, url, note, instructions) {
    if (auto() && aiReady()) {
      const msgs = S.describeMessages({ page, url, note, taxonomy: tax(), instructions }); let res;
      try { K.S.feat = 'Website description'; try { res = await K.S.sample(msgs, { modelTier: 'default', json: true, temperature: 0.2, maxTokens: 1400, cache: false }); } catch (e1) { K.S.feat = 'Website description'; res = await K.S.sample(msgs, { modelTier: 'default', temperature: 0.2, maxTokens: 1400, cache: false }); } } catch (e) { res = null; }
      const p = res && S.parseDescription(res.text, { taxonomy: tax() }); if (p && p.ok) return { ...p.result, engine: 'ai' };
    }
    return S.fallbackResult(page, url, tax());
  }

  /* ---------------------------------------------------------------- saving */
  let busy = false;
  /** Everything for one link: read it, describe it, file it, store it. Idempotent (the same page is never stored twice). Returns {ok, id, existing?, title}. */
  async function saveSite(input, opts = {}) {
    const url = S.normalizeUrl(input); if (!url) { K.toast('That does not look like a public web address.'); return { ok: false }; }
    const a = api(); if (!a) { K.toast('The Atlas is not ready yet. Open the Atlas tab once and try again.'); return { ok: false }; }
    if (!(AT().items || []).length && a.refresh) a.refresh();
    const id = S.siteId(url), have = items().find((i) => i.id === id || (S.isSite(i) && i.links.some((l) => S.siteKey(l.url) === S.siteKey(url))));
    if (have) { K.toast('Already saved: ' + have.title); if (opts.open !== false) setTimeout(() => openSite(have.id), 200); return { ok: true, existing: true, id: have.id, title: have.title }; }
    if (busy) { K.toast('One moment, still saving the last page.'); return { ok: false }; } busy = true;
    try {
      K.toast('Reading the page…', 6000); const r = await readPage(url), page = r.ok ? r.page : stub(url);
      K.toast(auto() && aiReady() ? 'Describing it with ' + K.aiName() + '…' : 'Writing a description…', 8000);
      const result = await describe(page, url, opts.note); if (!r.ok) result.accessNote = 'The page could not be read (' + r.error + ') so this has only its address' + (result.engine === 'ai' ? ' and what the AI could infer.' : '.');
      if (!(AT().items || []).length && a.refresh) a.refresh();
      const plan = S.toAtlasPlan({ url, page, engine: result.engine, note: opts.note }, result, AT().items || [], { taxonomy: tax() });
      if (plan.exists) { K.toast('Already saved: ' + plan.existingTitle); return { ok: true, existing: true, id: plan.id }; }
      for (const it of plan.create) a.create(flat(it), { silent: it.id === S.SITES_AREA });
      await waitFor(() => K.C('knowledge').get(plan.id));
      K.toast('Saved: ' + plan.title + (plan.category ? ' · ' + plan.category : '') + (result.engine === 'auto' ? ' (described automatically)' : '') + '. Undo: Atlas ↶', 5200);
      if (opts.open !== false) { K.S.sub = 'websites'; K.LS.set('sub', 'websites'); K.setTab('library'); K.render(); }
      return { ok: true, id: plan.id, title: plan.title, category: plan.category, engine: result.engine, read: r.ok };
    } catch (e) { K.toast('Could not save that page: ' + ((e && e.message) || e)); return { ok: false }; } finally { busy = false; }
  }
  /** Re-read and re-describe a saved website: replaces the generated description and page text; your own notes, tags and other links stay. */
  async function redescribe(id) {
    const it = items().find((x) => x.id === id), a = api(); if (!it || !a) return { ok: false };
    const url = (it.links[0] && it.links[0].url) || (it.extra && it.extra.siteUrl); K.toast('Reading the page again…', 6000);
    const r = await readPage(url), page = r.ok ? r.page : { ...stub(url), title: it.title, description: (it.links[0] || {}).desc || '', text: (it.links[0] || {}).text || '' };
    const result = await describe(page, url, S.splitNotes(it.notes).mine); const p = S.toRefreshPatch(it, { url, page }, result, { taxonomy: tax() });
    if (!(AT().items || []).length && a.refresh) a.refresh(); a.edit(id, p); K.toast(r.ok ? 'Updated the description.' : 'Could not re-read the page (' + r.error + '); kept the old text.'); return { ok: true };
  }

  /* ---------------------------------------------------------------- search: words, tags, category, page text, meaning */
  async function searchSites(q, limit = 60, o = {}) {
    const all = sites(); q = String(q || '').trim(); if (!q) return all.sort((a, b) => String((b.extra || {}).siteSaved || b.created).localeCompare(String((a.extra || {}).siteSaved || a.created))).map((i) => ({ id: i.id, why: '' }));
    const t = tax(), withTax = Object.assign(all.slice(), { taxonomy: null }), seen = new Set(), out = [], push = (id, why, snippet) => { if (!seen.has(id)) { seen.add(id); out.push({ id, why, snippet: snippet || '' }); } };
    for (const r of S.searchSites(all, q, { limit })) push(r.id, 'words', r.snippet);
    const cq = q.toLowerCase(); for (const it of all) { const c = KC.classify(all, it, t); if ((c.catName + ' ' + c.subName).toLowerCase().includes(cq) || it.meta.tags.some((x) => x.toLowerCase() === cq)) push(it.id, 'category'); }
    const docs = all.map((i) => ({ id: i.id, text: window.LGSemCore ? window.LGSemCore.itemText(i) : i.title }));
    try { if (!o.fast && window.LGSemantic && window.LGSemantic.enabled() && q.length > 2) { const r = await window.LGSemantic.search(q, docs, { limit: 30, wait: 5000 }); for (const x of r.results || []) if (x.why === 'words' || x.sem >= 0.3 || x.score >= 0.45) push(x.id, 'meaning'); } } catch (e) { /* the on-device model is optional */ }
    if (window.LGSemCore) for (const x of window.LGSemCore.rank(q, docs, { limit: 20 })) push(x.id, 'meaning');
    void withTax; return out.slice(0, limit);
  }

  /* ---------------------------------------------------------------- the Library → Websites screen */
  const WS = { q: '', cat: '', seq: 0 };
  const catOf = (it) => { const c = KC.classify(items(), it, tax()); return { cat: c.catName, sub: c.subName }; };
  const fav = (it) => { const l = it.links[0] || {}; const h = S.hostOf(l.url); return h ? 'https://www.google.com/s2/favicons?domain=' + encodeURIComponent(h) + '&sz=64' : ''; };
  function card(it, hit) {
    const l = it.links[0] || {}, c = catOf(it), d = S.splitNotes(it.notes).auto.split('\n\n')[0], kind = (it.meta.tags.find((t) => S.KINDS.map((k) => k.toLowerCase()).includes(t)) || '');
    const url = K.safeUrl(l.url) || '';
    return `<div class="ws-card" data-id="${esc(it.id)}"><div class="ws-h"><div class="ws-ico" style="background-image:url('${esc(fav(it))}')"></div><div style="min-width:0"><a class="ws-t" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(it.title)}</a><div class="ws-m">${esc(S.hostOf(l.url))} · ${esc(c.cat)}${c.sub ? ' › ' + esc(c.sub) : ''}${kind ? ' · ' + esc(kind) : ''}</div></div></div>
      <div class="ws-d">${esc(d)}</div>${hit && hit.snippet ? `<div class="ws-snip">${esc(hit.snippet)}</div>` : hit && hit.why && hit.why !== 'words' ? `<div class="ws-m">matched by ${esc(hit.why)}</div>` : ''}
      <div class="ws-tags">${it.meta.tags.filter((t) => t !== 'website').slice(0, 8).map((t) => `<span>#${esc(t)}</span>`).join('')}</div>
      <div class="ws-act"><a href="${esc(url)}" target="_blank" rel="noopener noreferrer"><button class="btn small primary">Open ↗</button></a><button class="btn small" data-ws="edit">✎ Edit</button><button class="btn small ghost" data-ws="again" title="Read the page again and rewrite the description">⟳ Re-describe</button><button class="btn small ghost" data-ws="atlas">In Atlas</button><button class="btn small ghost" data-ws="copy">Copy link</button></div></div>`;
  }
  async function paint(el, o = {}) {
    const mine = ++WS.seq, hits = await searchSites(WS.q, 60, o); if (mine !== WS.seq || !$('#wsGrid', el)) return;
    if (o.fast && WS.q.length > 2 && window.LGSemantic && window.LGSemantic.enabled()) setTimeout(() => { if (mine === WS.seq) paint(el); }, 0); // words now, meaning a moment later
    const m = new Map(sites().map((i) => [i.id, i])), t = tax(), chips = new Map();
    for (const h of hits) { const it = m.get(h.id); if (!it) continue; const c = KC.classify(items(), it, t); chips.set(c.catName, (chips.get(c.catName) || 0) + 1); }
    const shown = hits.filter((h) => { const it = m.get(h.id); return it && (!WS.cat || KC.classify(items(), it, t).catName === WS.cat); });
    $('#wsChips', el).innerHTML = chips.size > 1 || WS.cat ? `<button class="ws-chip ${WS.cat ? '' : 'on'}" data-cat="">All<small>${hits.length}</small></button>` + [...chips].map(([n, c]) => `<button class="ws-chip ${WS.cat === n ? 'on' : ''}" data-cat="${esc(n)}">${esc(n)}<small>${c}</small></button>`).join('') : '';
    $('#wsCount', el).textContent = `${shown.length} website${shown.length === 1 ? '' : 's'}${WS.q ? ' for “' + WS.q + '”' : ''}`;
    $('#wsGrid', el).innerHTML = shown.length ? shown.map((h) => card(m.get(h.id), h)).join('') : `<div class="ws-empty" style="grid-column:1/-1">${m.size ? 'No saved website matches that.' + (WS.q ? ' Try fewer words, or a subject like “ai”.' : '') : 'No websites yet. Paste a link above, or just paste one anywhere in Galaxy.'}</div>`;
    $$('[data-cat]', el).forEach((b) => b.onclick = () => { WS.cat = b.dataset.cat; paint(el); });
    $$('.ws-card', el).forEach((c) => { const id = c.dataset.id; c.querySelectorAll('[data-ws]').forEach((b) => b.onclick = async () => { const act = b.dataset.ws; if (act === 'edit') openSite(id); else if (act === 'again') { b.disabled = true; b.textContent = 'Working…'; await redescribe(id); } else if (act === 'atlas') { K.setTab('atlas'); setTimeout(() => api() && api().select(id, true), 350); } else if (act === 'copy') { try { navigator.clipboard.writeText((items().find((x) => x.id === id).links[0] || {}).url); K.toast('Link copied.'); } catch (e) { K.toast('Could not copy.'); } } }); });
  }
  function drawLibrary(el) {
    el.innerHTML = `<div class="ws"><div class="card ws-top"><div class="sec-h" style="margin:0"><h3>Websites</h3><span class="faint" style="font-size:13px" id="wsCount"></span></div>
      <div class="ws-add"><input class="inp" id="wsUrl" type="url" inputmode="url" placeholder="Paste any web page link…" autocomplete="off"><button class="btn primary" id="wsSave">Save &amp; describe</button><button class="btn" id="wsPaste" title="Paste from the clipboard and save">📋 Paste</button></div>
      <label class="ws-opt"><input type="checkbox" id="wsAuto" ${auto() ? 'checked' : ''}><span>Describe with my AI when I have a key (otherwise it is written automatically from the page). Either way the page is saved, filed in a category and made searchable.</span></label>
      <div class="faint" style="font-size:12.5px">Also: paste a link anywhere in Galaxy, share a page from your phone to Galaxy, or tell Jarvis / Claude “save https://…”.</div></div>
      <div class="ws-bar"><input class="inp" id="wsQ" type="search" placeholder="Search websites by anything: topic, word, tag, what the page says…" autocomplete="off" value="${esc(WS.q)}"></div>
      <div class="ws-chips" id="wsChips"></div><div class="ws-grid" id="wsGrid"></div></div>`;
    const root = $('.ws', el), save = async () => { const v = $('#wsUrl', el).value.trim(); if (!v) return; const p = S.classifyPaste(v) || (R && R.classifyPaste(v)); if (!p || p.kind !== 'site') { if (p && window.LGReelsUI) { await window.LGReelsUI.smartCapture(v); return; } K.toast('That does not look like a web page link.'); return; } $('#wsUrl', el).value = ''; const o = await saveSite(p.url, { open: false }); if (o.ok) paint(root); };
    $('#wsSave', el).onclick = save; $('#wsUrl', el).onkeydown = (e) => { if (e.key === 'Enter') save(); };
    $('#wsPaste', el).onclick = async () => { let t = ''; try { t = await navigator.clipboard.readText(); } catch (e) { /* blocked */ } if (!t) { $('#wsUrl', el).focus(); K.toast('Paste the link into the box.'); return; } $('#wsUrl', el).value = t.trim(); save(); };
    $('#wsAuto', el).onchange = (e) => { K.LS.set(AUTO, !!e.target.checked); K.toast(e.target.checked ? 'Using your AI for descriptions when a key is set.' : 'Descriptions are written automatically from the page.'); };
    let qt = 0; $('#wsQ', el).oninput = (e) => { WS.q = e.target.value.trim(); clearTimeout(qt); qt = setTimeout(() => paint(root, { fast: true }), 150); };
    paint(root);
  }
  K.renderers.push(function websitesTab() {
    if (K.S.tab !== 'library' || K.S.sub !== 'websites') return; const el = document.getElementById('libBody'); if (!el) return;
    const sig = sites().map((i) => i.id + '|' + i.title + '|' + i.notes.length + '|' + i.meta.tags.length).join(',') + '|' + K.S.sub;
    const have = el.querySelector('.ws'); if (have && have.dataset.sig === sig) return; // an unchanged list keeps its scroll position and the text being typed
    if (have && document.activeElement && have.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') { have.dataset.sig = sig; paint(have); return; }
    drawLibrary(el); const r = el.querySelector('.ws'); if (r) r.dataset.sig = sig;
  });

  /* ---------------------------------------------------------------- the editor for one website */
  function openSite(id) {
    const it = items().find((x) => x.id === id); if (!it) return K.toast('Website not found.');
    const l = it.links[0] || {}, parts = S.splitNotes(it.notes), t = tax(), c0 = KC.classify(items(), it, t);
    const subsOf = (cid) => (t.cats.find((c) => c.id === cid) || { subs: [] }).subs;
    const st = { title: it.title, desc: parts.auto, mine: parts.mine, tags: it.meta.tags.filter((x) => x !== 'website').join(', '), cat: c0.cat, sub: c0.sub || '' };
    K.openModal(`<div class="wsm"><h3>🌐 ${esc(it.title)}</h3><div class="faint" style="font-size:12.5px;overflow-wrap:anywhere"><a href="${esc(K.safeUrl(l.url) || '')}" target="_blank" rel="noopener noreferrer">${esc(l.url || '')}</a></div>
      <label class="l">Title</label><input class="inp" type="text" id="wsTitle" value="${esc(st.title)}">
      <label class="l">Description <span class="faint">(the generated part; edit freely)</span></label><textarea class="inp" id="wsDesc" rows="9">${esc(st.desc)}</textarea>
      <div class="ws-g2"><div><label class="l">Category</label><select class="inp" id="wsCat">${t.cats.map((c) => `<option value="${esc(c.id)}" ${c.id === st.cat ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div><div><label class="l">Subcategory</label><select class="inp" id="wsSub"></select></div></div>
      <label class="l">Hashtags <span class="faint">(searchable; include the broad subject, e.g. ai)</span></label><input class="inp" type="text" id="wsTags" value="${esc(st.tags)}">
      <label class="l">My notes</label><textarea class="inp" id="wsMine" rows="3" placeholder="Why you saved it, what to try…">${esc(st.mine)}</textarea>
      <div class="faint" style="font-size:12px;margin:8px 0">The page's own text (${(l.text || '').length.toLocaleString()} characters) is stored with the link so a search finds words that only the page says.</div>
      <div class="row" style="justify-content:flex-end;flex-wrap:wrap"><button class="btn ghost" data-close>Close</button><button class="btn" id="wsDel">Delete</button><button class="btn" id="wsAtl">Open in Atlas</button><button class="btn primary" id="wsOk">Save changes</button></div></div>`, () => {
      const fillSubs = () => { $('#wsSub').innerHTML = '<option value="">(general)</option>' + subsOf($('#wsCat').value).map((x) => `<option value="${esc(x.id)}" ${x.id === st.sub ? 'selected' : ''}>${esc(x.name)}</option>`).join(''); };
      fillSubs(); $('#wsCat').onchange = () => { st.sub = ''; fillSubs(); };
      $('#wsAtl').onclick = () => { K.closeModal(); K.setTab('atlas'); setTimeout(() => api() && api().select(id, true), 350); };
      $('#wsDel').onclick = () => { K.confirmBox(`Delete “${esc(it.title)}”? You can undo it in the Atlas (↶) right after.`, 'Delete', () => { const a = api(); if (!(AT().items || []).length && a.refresh) a.refresh(); a.remove(id); K.closeModal(); K.toast('Deleted. Undo: Atlas ↶'); }); };
      $('#wsOk').onclick = () => {
        const a = api(); if (!a) return; if (!(AT().items || []).length && a.refresh) a.refresh();
        const sub = $('#wsSub').value, cat = $('#wsCat').value, tags = [...new Set(['website', ...$('#wsTags').value.split(/[\s,]+/).map(S.tagOf).filter((x) => x.length >= 2)])].slice(0, 20);
        const desc = $('#wsDesc').value.trim(), mine = $('#wsMine').value.trim();
        a.edit(id, { title: $('#wsTitle').value.trim().slice(0, 300) || it.title, notes: mine ? desc + S.SEP + mine : desc, meta: { ...it.meta, tags, domain: sub || (cat && cat !== 'c-other' ? cat : '') } });
        K.closeModal(); K.toast('Saved.');
      };
    });
  }

  /* ---------------------------------------------------------------- entry points: paste anywhere, capture box, share sheet, Jarvis */
  const recognises = (text) => { const p = S.classifyPaste(text); return !!p; };
  async function capture(text, opts = {}) { const p = S.classifyPaste(text); if (!p) return false; const note = String(text).replace(/\S*https?:\/\/\S+/g, ' ').replace(/\s+/g, ' ').trim(); await saveSite(p.url, { note: note.length > 3 ? note : '', ...opts }); return true; }
  const intercept = (text) => { const p = S.classifyPaste(text); if (!p || !p.pure) return false; capture(text); return true; };
  window.LGSitesUI = { saveSite, redescribe, searchSites, openSite, capture, intercept, recognises, sites, readPage, describe };
})();
