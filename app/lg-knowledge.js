/* Learning Galaxy — Atlas (knowledge system UI).
 * Nested tree + labelled cross-links + 2D/3D graph + cards + editor + search with live discovery + quick capture.
 * Data: cloud-synced collection `knowledge` (see lg-knowledge-core.js). Existing topics/notes/progress are never modified;
 * an Atlas item may point at a topic (`topicRef`) and shows its status read-only.
 * Talks to the main app only through window.LGCore, like the Brain does. */
(function () {
  'use strict';
  const K = window.LGCore, Core = window.LGKCore;
  if (!K || !Core) { console.warn('Atlas disabled: LGCore or LGKCore missing'); return; }
  const { S, C, put, patch, del, render, toast, esc, LS } = K;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const COL = { area: '#FFB547', topic: '#5EC8FF', concept: '#B48CFF', resource: '#3DDC97', project: '#FF7A90', note: '#9AA3C7' };
  const TYPE_NAME = { area: 'Area', topic: 'Topic', concept: 'Concept', resource: 'Resource', project: 'Project', note: 'Note' };
  const COLLECTION = Core.COLLECTION;
  const colr = (x) => (x ? Core.colorFor(x, A.colorBy, A.map, A.tax) : '#9AA3C7');
  const cls = (x) => Core.classify(A.map, x, A.tax);
  const clsName = (c) => c.catName + (c.subName ? ' › ' + c.subName : '');
  /** Category filter (chips): {cat, sub}. Empty = everything. */
  const passF = (x) => { const f = A.filter; if (!f || !f.cat) return true; const c = cls(x); return c.cat === f.cat && (!f.sub || c.sub === f.sub); };
  const A = { sel: null, view: LS.get('knView', '2d'), pane: 'tree', q: '', collapsed: LS.get('knCollapsed', {}), cardType: 'all', cardSort: 'tree',
    colorBy: ((v) => (v === 'domain' ? 'subcategory' : v))(LS.get('knColorBy', 'category')), filter: LS.get('knFilter', { cat: '', sub: '' }), tax: null, focus: false, lbl: true, items: [], map: new Map(), undo: [], best: null, web: [], webSeq: 0, hover: null, built: false, pend: new Map() };
  window.LGAtlas = A;
  const short = (t) => String(t);
  const narrow = () => { const h = $('#knHost'); return !!h && h.clientWidth < 700; };
  const dt = (u) => (typeof u === 'number' ? u : Date.parse(u) || 0);

  /* ------------------------------------------------------------------ data */
  function refresh() {
    A.items = [...C(COLLECTION).values()].map((d) => Core.normalize(d, d.id));
    A.map = Core.byId(A.items);
    A.tax = Core.taxonomy(C('meta').get('atlasTaxonomy') || null);
    if (A.filter.cat && !A.tax.node.has(A.filter.cat)) A.filter = { cat: '', sub: '' };
    if (A.sel && !A.map.has(A.sel)) A.sel = null;
  }
  const get = (id) => A.map.get(id);
  const kids = (p) => Core.childrenOf(A.items, p);
  const dataOf = (it) => { const { id, ...d } = it; if (d.extra) { Object.assign(d, d.extra); delete d.extra; } delete d.updated; return d; };

  /** Every write goes through here so Undo can invert it. `prev` holds the old values of the patched fields. */
  function record(entry) { A.undo.push(entry); if (A.undo.length > 60) A.undo.shift(); updUndo(); }
  function edit(id, p, opts = {}) {
    const cur = get(id); if (!cur) return;
    const prev = {}; for (const k of Object.keys(p)) prev[k] = cur[k];
    const last = A.undo[A.undo.length - 1], now = Date.now();
    if (opts.burst && last && last.kind === 'patch' && last.id === id && Object.keys(p).every((k) => k in last.prev) && now - last.at < 1500) last.at = now;
    else record({ kind: 'patch', id, prev, at: now });
    Object.assign(cur, p); // optimistic: the next snapshot confirms it
    patch(COLLECTION, id, p);
  }
  function editMany(patches, label) {
    if (!patches.length) return;
    record({ kind: 'batch', label, steps: patches.map((x) => ({ id: x.id, prev: Object.fromEntries(Object.keys(x.patch).map((k) => [k, (get(x.id) || {})[k]])) })), at: Date.now() });
    for (const x of patches) { const cur = get(x.id); if (cur) Object.assign(cur, x.patch); patch(COLLECTION, x.id, x.patch); }
  }
  function create(fields, opts = {}) {
    if (fields.order == null) fields = Object.assign({}, fields, { order: kids(fields.parent || null).length });
    const it = Core.makeItem(fields); const id = it.id;
    put(COLLECTION, id, dataOf(it)); A.items.push(it); A.map.set(id, it);
    if (!opts.silent) record({ kind: 'create', id, at: Date.now() });
    return it;
  }
  function remove(id) {
    const it = get(id); if (!it) return;
    const fix = Core.deletionPatches(A.items, id);
    record({ kind: 'delete', id, data: dataOf(it), fix: fix.map((x) => ({ id: x.id, prev: Object.fromEntries(Object.keys(x.patch).map((k) => [k, (get(x.id) || {})[k]])) })), at: Date.now() });
    for (const x of fix) patch(COLLECTION, x.id, x.patch);
    del(COLLECTION, id);
    if (A.sel === id) A.sel = it.parent && get(it.parent) ? it.parent : null;
  }
  function undo() {
    const e = A.undo.pop(); updUndo(); if (!e) return toast('Nothing to undo');
    if (e.kind === 'patch') patch(COLLECTION, e.id, e.prev);
    else if (e.kind === 'batch') e.steps.forEach((s) => patch(COLLECTION, s.id, s.prev));
    else if (e.kind === 'create') del(COLLECTION, e.id);
    else if (e.kind === 'creates') e.ids.forEach((id) => del(COLLECTION, id));
    else if (e.kind === 'delete') { put(COLLECTION, e.id, e.data); e.fix.forEach((s) => patch(COLLECTION, s.id, s.prev)); }
    toast('Undone');
  }
  const updUndo = () => { const b = $('#knUndo'); if (b) b.disabled = !A.undo.length; };

  /* ------------------------------------------------------------------ link previews (public no-key sources; client-side cache) */
  const PV = LS.get('knPv', {}); const pvPend = {};
  const persistPv = () => { try { LS.set('knPv', PV); } catch (e) { /* quota */ } };
  async function pvFetch(url) {
    if (!Core.isUrl(url) || PV[url] || pvPend[url]) return; const k = Core.linkKind(url);
    if (k.kind === 'instagram') { PV[url] = {}; return; }
    pvPend[url] = 1; let d = {};
    try {
      const enc = encodeURIComponent(url);
      if (['youtube', 'playlist', 'vimeo', 'twitter', 'tiktok'].includes(k.kind)) { const j = await (await fetch('https://noembed.com/embed?url=' + enc)).json(); d = { title: j.title, author: j.author_name, image: j.thumbnail_url }; }
      else { const j = await (await fetch('https://api.microlink.io/?url=' + enc)).json(); d = j.status === 'success' ? { title: j.data.title, desc: j.data.description, image: j.data.image && j.data.image.url, author: j.data.publisher } : { err: 1 }; }
    } catch (e) { d = { err: 1 }; }
    PV[url] = d; if (!d.err) persistPv(); pvRefreshSoon();
  }
  let pvT; const pvRefreshSoon = () => { clearTimeout(pvT); pvT = setTimeout(() => { $$('.kn-pv[data-url]:not(.emb)').forEach((e) => { const t = document.createElement('div'); t.innerHTML = pvCard(e.dataset.url, e.dataset.label, e.classList.contains('slim')); e.replaceWith(t.firstElementChild); }); if (A.view === 'cards' && S.tab === 'atlas') drawCards(); }, 200); };
  function thumbOf(url) { const k = Core.linkKind(url); if (k.thumb) return k.thumb; pvFetch(url); return (PV[url] || {}).image || ''; }
  function pvCard(url, label, slim) {
    const k = Core.linkKind(url), d = PV[url] || {}, th = thumbOf(url), emb = !!k.embed;
    const t1 = label || d.title || (k.kind === 'instagram' ? (k.profile ? '@' + k.id : 'Instagram ' + k.id) : k.name);
    const t2 = label && d.title && d.title !== label ? d.title : d.desc || '';
    return `<div class="kn-pv ${slim ? 'slim' : ''}" data-url="${esc(url)}" data-label="${esc(label || '')}"><div class="kn-pvi" ${emb ? 'data-play' : ''}>${th ? `<img src="${esc(th)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : `<span class="kn-pvic">🔗</span>`}${emb ? '<span class="kn-play">▶</span>' : ''}</div><div class="kn-pvb"><b>${esc(t1)}</b>${t2 ? `<small>${esc(t2.slice(0, 110))}</small>` : ''}<small>${esc(k.name)}${d.author ? ' · ' + esc(d.author) : ''} · <a href="${esc(url)}" target="_blank" rel="noopener noreferrer">open ↗</a></small></div></div>`;
  }
  document.addEventListener('click', (e) => {
    const pl = e.target.closest && e.target.closest('.kn [data-play], .kn-full [data-play]'); if (!pl) return;
    const box = pl.closest('.kn-pv'), k = Core.linkKind(box.dataset.url); if (!k.embed) return;
    const f = document.createElement('iframe'); f.src = k.embed + (k.kind === 'youtube' ? '?autoplay=1&rel=0' : k.kind === 'playlist' ? '&autoplay=1&rel=0' : '');
    f.style.height = (k.kind === 'youtube' || k.kind === 'playlist' ? box.clientWidth * 9 / 16 : Math.min(520, Math.max(400, box.clientWidth * 1.25))) + 'px';
    f.allow = 'autoplay; encrypted-media; picture-in-picture'; f.allowFullscreen = true; f.referrerPolicy = 'strict-origin-when-cross-origin'; pl.replaceWith(f); box.classList.add('emb');
  });

  /* ------------------------------------------------------------------ styles + shell */
  function css() {
    if ($('#knCss')) return;
    const s = document.createElement('style'); s.id = 'knCss';
    s.textContent = `
#knHost{container-type:inline-size}
.kn{display:flex;flex-direction:column;gap:10px;margin-top:6px}
.kn-top{display:flex;gap:8px;align-items:center;position:relative;flex-wrap:wrap}
.kn-top h2{margin:0 8px 0 0;font:700 20px var(--f-hud,inherit)}
.kn-q{flex:1 1 260px;min-width:0}
.kn-sub{display:none;gap:6px}
.kn-sub button{flex:1}
.kn-main{display:grid;grid-template-columns:270px minmax(0,1fr) 380px;gap:10px;height:calc(100vh - 170px);min-height:560px}
.kn-pane{min-height:0;overflow:auto;background:var(--panel);border:1px solid var(--line);border-radius:var(--r-md,14px)}
.kn-ph{display:flex;gap:6px;align-items:center;padding:8px 10px;position:sticky;top:0;background:var(--panel);z-index:3;border-bottom:1px solid var(--line)}
.kn-ph b{flex:1}
.kn-stagebox{display:flex;flex-direction:column;overflow:hidden;padding:0}
.kn-bar{display:flex;gap:6px;flex-wrap:wrap;align-items:center;padding:6px 8px;border-bottom:1px solid var(--line)}
.kn-seg{display:inline-flex;border:1px solid var(--line);border-radius:10px;overflow:hidden}
.kn-seg button{border:0;border-radius:0;background:none;padding:6px 10px;color:var(--fg-2);cursor:pointer}
.kn-seg button.on{background:var(--accent);color:var(--accent-ink);font-weight:700}
.kn .b{background:var(--panel-2);border:1px solid var(--line);border-radius:9px;padding:6px 10px;color:var(--fg);cursor:pointer;min-height:34px}
.kn .b:hover{border-color:var(--accent)} .kn .b.pri{background:var(--accent);color:var(--accent-ink);border-color:var(--accent);font-weight:700} .kn .b.dng{color:var(--crit)} .kn .b.sm{min-height:28px;padding:3px 8px;font-size:12px} .kn .b:disabled{opacity:.4;cursor:default}
.kn input,.kn select,.kn textarea{width:100%;background:var(--bg-2,var(--panel-2));border:1px solid var(--line);border-radius:9px;padding:7px 9px;min-height:36px;color:var(--fg);font:inherit}
.kn input[type=checkbox]{width:auto;min-height:0} .kn input[type=range]{padding:0;min-height:0}
.kn textarea{min-height:120px;resize:vertical}
.kn-c2,.kn-c3,.kn-c23{display:none}
.kn-stage.v-2d .kn-c2,.kn-stage.v-2d .kn-c23,.kn-stage.v-3d .kn-c3,.kn-stage.v-3d .kn-c23{display:inline-flex;align-items:center;gap:6px}
.kn-view{position:relative;flex:1;min-height:0;overflow:hidden;background:radial-gradient(ellipse at 18% 12%,rgb(120 90 255 / .22),transparent 55%),radial-gradient(ellipse at 88% 85%,rgb(14 130 190 / .25),transparent 55%),radial-gradient(circle at 50% 40%,#0a1730,#02060f)}
#knSvg,#knCv,#knCards{position:absolute;inset:0;width:100%;height:100%;display:none}
#knSvg,#knCv{touch-action:none}
.v-2d #knSvg,.v-3d #knCv{display:block} .v-cards #knCards{display:block}
#knCards{overflow:auto;padding:10px;background:var(--bg)}
.kn-semb{margin-left:6px;font-size:11.5px!important;padding:2px 8px!important;min-height:0!important}.kn-semb.on{border-color:var(--good,#3ddc97);color:var(--good,#3ddc97)}
.kn-cats{display:flex;flex-direction:column;gap:6px;margin:0 0 8px}
.kn-crow{display:flex;gap:6px;overflow-x:auto;scrollbar-width:thin;padding-bottom:2px;-webkit-overflow-scrolling:touch}
.kn-cc{flex:none;display:inline-flex;align-items:center;gap:6px;border:1px solid var(--line);background:var(--panel);color:var(--fg-2);border-radius:999px;padding:5px 11px;font:600 12.5px var(--f-body,system-ui);cursor:pointer;min-height:32px}
.kn-cc i{width:9px;height:9px;border-radius:50%;background:var(--cc)}.kn-cc span{color:var(--fg-3);font-weight:500}
.kn-cc.on{border-color:var(--cc);background:color-mix(in srgb,var(--cc) 18%,var(--panel));color:var(--fg)}.kn-ccm{border-style:dashed}
.kn-csub .kn-cc{font-weight:500;min-height:28px;padding:3px 10px}.kn-cnote{font-size:11.5px;color:var(--fg-3);align-self:center;white-space:nowrap}
.kn-ctx{opacity:.5}
.kn-cm{border:1px solid var(--line);border-left:5px solid var(--cc);border-radius:12px;padding:8px;display:flex;flex-direction:column;gap:5px}
.kn-cm input[type=color]{width:38px;min-width:38px;height:34px;padding:2px;border-radius:8px}.kn-cms{padding-left:14px}
.kn-freg{position:absolute;border-radius:22px;border:1.5px dashed color-mix(in srgb,var(--c) 55%,transparent);background:color-mix(in srgb,var(--c) 6%,transparent);pointer-events:none}
.kn-freg span{position:absolute;left:16px;top:10px;font:700 15px var(--f-hud,system-ui);color:var(--c);letter-spacing:.02em}
.kn-fem{position:absolute;left:50%;top:40%;transform:translate(-50%,-50%);text-align:center;color:#b6bdd6;background:#15161cE6;border:1px solid #3a3d4b;border-radius:14px;padding:14px 18px;line-height:1.8}
.kn-full.embed{position:absolute;inset:0;z-index:1}.kn-full.embed .kn-fbar{padding-top:8px}
.kn-fab[hidden]{display:none}.kn-fab{align-self:flex-start;margin:6px 12px 0;position:relative;z-index:6;display:inline-flex;align-items:center;gap:6px;background:#2a2d3d;border:1px solid #7c9cff;color:#dfe6ff;border-radius:999px;padding:2px 4px 2px 10px;font-size:12px}
.kn-fc.core{box-shadow:0 0 0 2px var(--c),0 0 16px color-mix(in srgb,var(--c) 60%,transparent)}
.kn-full{position:fixed;inset:0;z-index:200;display:flex;flex-direction:column;background:#1B1C23;color:#e8eaf8;font:14px/1.4 var(--f-body,system-ui,sans-serif)}
.kn-ft{width:100%;border-collapse:collapse;margin-top:8px;font-size:13px}.kn-ft th{width:74px;text-align:left;vertical-align:top;padding:7px 6px 7px 0;color:var(--fg-3);font-size:11px;text-transform:uppercase;letter-spacing:.05em;border-top:1px solid #3a3d4b}.kn-ft th small{display:block;opacity:.7}.kn-ft td{padding:6px 0;border-top:1px solid #3a3d4b;min-width:0}
.kn-vt{margin:0 0 8px;font-size:12.5px}.kn-vt summary{cursor:pointer;color:#9fb4ff}.kn-vd,.kn-vx{margin-top:5px;color:var(--fg-2);overflow-wrap:anywhere;white-space:pre-wrap}.kn-vx{max-height:24vh;overflow:auto;border-left:2px solid #3a4375;padding-left:8px;color:var(--fg-3)}
.kn-fnotes{max-height:22vh;overflow:auto;color:var(--fg-2);overflow-wrap:anywhere}.kn-fnone{color:var(--fg-3);font-size:12px}.kn-fvids{display:grid;gap:6px}.kn-ft .kn-pv{margin-bottom:5px}.kn-ft .kn-pvb small{white-space:normal}
.kn-fjar{position:absolute;right:10px;top:calc(var(--fbh,56px) + 8px);width:min(340px,calc(100% - 20px));height:min(38vh,310px);min-height:210px;display:flex;flex-direction:column;background:#171821F2;border:1px solid #52608a;border-radius:12px;overflow:hidden;z-index:5;box-shadow:0 8px 30px #000b}
.kn-fjar[hidden]{display:none}.kn-fjar.big{width:min(520px,calc(100% - 20px));height:min(70vh,620px)}
.kn-fjh{display:flex;gap:5px;align-items:center;padding:6px 7px;background:#202230;border-bottom:1px solid #3a3d4b;flex:none}.kn-fjh b{white-space:nowrap}.kn-fjcontext{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;color:#aab2cd;font-size:11px}
.kn-fjlog{flex:1;min-height:0;overflow:auto;padding:8px;display:flex;flex-direction:column;gap:6px}.kn-fjm{align-self:flex-end;max-width:90%;background:#343b56;border-radius:10px;padding:6px 9px;white-space:normal;font-size:13px;overflow-wrap:anywhere}.kn-fjm.bot{align-self:flex-start;background:#242737}.kn-fjempty{color:#969db4;font-size:12px;margin:auto;text-align:center;padding:10px}
.kn-fjform{display:flex;gap:5px;padding:6px;border-top:1px solid #3a3d4b;flex:none}.kn-fjform input{flex:1;min-width:0;background:#10121a;color:#e8eaf8;border:1px solid #3a3d4b;border-radius:8px;padding:7px 9px}
.kn-fbar{display:flex;gap:8px;align-items:center;padding:8px 12px;background:#15161cF2;border-bottom:1px solid #2c2e3a;flex-wrap:nowrap;padding-top:max(8px,env(safe-area-inset-top));position:relative;z-index:6}
.kn-ftitle{font-size:15px;white-space:nowrap;letter-spacing:.02em}.kn-fsp{flex:1}
.kn-fbar input{flex:1 1 220px;min-width:0;max-width:360px;height:38px;border-radius:10px}.kn-fbar select{width:auto;max-width:190px;height:38px;border-radius:10px;min-width:0}
.kn-fi{height:38px;min-width:38px;padding:0 12px;display:inline-flex;align-items:center;justify-content:center;gap:6px;background:#23263400;border:1px solid #3a3d4b;border-radius:10px;color:#dfe6ff;font:inherit;font-size:15px;cursor:pointer;flex:none;background:#232634}
.kn-fi span{font-size:13px}.kn-fi:hover{border-color:#7c9cff}.kn-fi.on{background:#2f3a66;border-color:#7c9cff}
.kn-fi.kn-fx{background:#3a2230;border-color:#7a3b52;color:#ffd5de;font-size:18px;min-width:42px}.kn-fi.kn-fx:hover{background:#5a2a40;border-color:#ff7a99}
.kn-fi[hidden]{display:none}
.kn-fopt{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:8px 12px;background:#1a1c26F2;border-bottom:1px solid #2c2e3a;position:relative;z-index:6}.kn-fopt[hidden]{display:none}
.kn-fopt label{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:#aab2cd}.kn-fopt select{height:34px;border-radius:8px;max-width:190px}
.kn-fview{position:relative;flex:1;min-height:0;overflow:hidden;touch-action:none;cursor:grab;background-color:#1B1C23;background-image:url(data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABwAAAAcCAIAAAD9b0jDAAAAUUlEQVR42mOUllFmoDZgYqABGDV01NBRQ+lrKDMzEwsLMyMjIzUNFRUVkZOR5uRgp6ahf//8+f3nz7//JHifhaCK12/ejSapUUNHDR01lBgAACeoC/+ESClsAAAAAElFTkSuQmCC);background-size:28px 28px}
.kn-fview:active{cursor:grabbing}
.kn-fworld{position:absolute;left:0;top:0;transform-origin:0 0}
.kn-fworld svg{position:absolute;left:0;top:0;overflow:visible;pointer-events:none}
.kn-eh{fill:none;stroke:#3d4580}.kn-ex{fill:none;stroke:#c58cff;stroke-dasharray:6 5}
.kn-el{fill:#d9b8ff;font-size:11px;text-anchor:middle;paint-order:stroke;stroke:#1B1C23;stroke-width:3px}
.kn-fc{position:absolute;width:168px;height:64px;box-sizing:border-box;padding:6px 9px 8px;border-radius:10px;background:#23252fF2;border:1px solid #3a3d4b;border-left:4px solid var(--c);cursor:pointer;user-select:none;display:flex;flex-direction:column;justify-content:space-between;box-shadow:0 2px 10px #0008;transition:opacity .15s,box-shadow .15s}
.kn-fc:hover{box-shadow:0 0 0 1px var(--c),0 4px 16px #000a;z-index:3}
.kn-fc.sel{box-shadow:0 0 0 2px #fff,0 0 18px var(--c);z-index:4}.kn-fc.dim{opacity:.22}.kn-fc.hit{box-shadow:0 0 0 2px #ffe08a}
.kn-fct{font-weight:600;font-size:12.5px;line-height:1.2;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.kn-fcm{display:flex;justify-content:space-between;font-size:10.5px;color:#9aa0b8;gap:6px}.kn-fcm span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.kn-fcp{height:3px;border-radius:2px;background:#ffffff1c;overflow:hidden}.kn-fcp i{display:block;height:100%;background:var(--c)}
.kn-leg2{position:absolute;left:10px;bottom:10px;display:flex;gap:10px;flex-wrap:wrap;max-width:60%;font-size:11px;color:#b6bdd6;background:#10111699;padding:6px 9px;border-radius:9px;pointer-events:none}.kn-leg2 i{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:4px}
.kn-fpanel{position:absolute;right:10px;bottom:10px;width:min(430px,calc(100% - 20px));max-height:calc(100% - 20px);overflow:auto;background:#171821F2;border:1px solid #3a3d4b;border-radius:12px;padding:10px;z-index:5;box-shadow:0 8px 30px #000a}
.kn-chip{display:inline-flex;gap:4px;background:#262836;border:1px solid #3a3d4b;border-radius:12px;padding:1px 8px;margin:0 4px 4px 0;cursor:pointer}.kn-chip i{color:#c58cff;font-style:normal}
@media(max-width:700px){.kn-fbar{gap:6px;padding:6px 8px}.kn-fbar .kn-ftitle,.kn-fsp,.kn-fi span{display:none}.kn-fbar input{flex:1 1 auto;max-width:none}.kn-fbar select{max-width:96px;font-size:12px}.kn-fbar input{min-width:90px}.kn-fi{min-width:40px;padding:0 8px}.kn-fi.kn-fx{min-width:44px}.kn-fab{justify-content:space-between;font-size:12px}#knFinfo{display:none}.kn-leg2{max-width:96%;left:6px;bottom:6px;font-size:10px;gap:6px}.kn-full.hasfp .kn-leg2{display:none}.kn-fpanel{right:6px;left:6px;width:auto;bottom:6px;max-height:62%}.kn-ft th{width:58px}.kn-fjar{top:calc(var(--fbh,52px) + 8px);right:6px;width:min(300px,calc(100% - 12px));height:min(30vh,260px);min-height:185px}.kn-fjar.big{width:calc(100% - 12px);height:min(52vh,440px)}.kn-full.hasfp.jar-open .kn-fjar:not(.big){top:auto;bottom:6px;left:6px;right:6px;width:auto;height:auto;min-height:0}.kn-full.hasfp.jar-open .kn-fjar:not(.big) .kn-fjlog{display:none}.kn-full.hasfp.jar-open .kn-fpanel{bottom:100px;max-height:calc(100% - 215px)}.kn-fjh .b{padding:4px 7px;min-width:32px}}
.kn-legend{position:absolute;left:8px;bottom:8px;font-size:11px;color:#9EC0DD;background:#02060fcc;padding:5px 8px;border-radius:8px;display:flex;gap:8px;flex-wrap:wrap;max-width:92%;pointer-events:none;z-index:2}
.v-cards .kn-legend{display:none} .kn-legend i{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:3px}
.kn-hint{position:absolute;right:8px;top:6px;font-size:11px;color:#9EC0DD;pointer-events:none;display:none}
.v-3d .kn-hint{display:block}
.kn-tn{display:flex;align-items:center;gap:4px;padding:4px 6px;border-radius:8px;cursor:pointer;min-height:34px}
.kn-tn:hover{background:var(--panel-2)} .kn-tn.sel{background:rgb(var(--c-acc) / .18);outline:1px solid var(--accent)} .kn-tn.dz{outline:2px dashed var(--accent)}
.kn-tg{width:22px;text-align:center;color:var(--fg-3);flex:none} .kn-dot{width:10px;height:10px;border-radius:50%;flex:none;display:inline-block}
.kn-tt{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.kn-xl{font-size:11px;color:var(--fg-3);background:var(--panel-2);border-radius:10px;padding:0 6px}
.kn-kids{margin-left:14px;border-left:1px dashed var(--line);padding-left:4px}
.kn-root{margin:10px 4px;padding:8px;border:1px dashed var(--line);border-radius:8px;color:var(--fg-3);font-size:12px;text-align:center} .kn-root.dz{border-color:var(--accent);color:var(--fg)}
.kn-sec{padding:10px} .kn-sec h3{margin:0 0 6px;font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--fg-3)}
.kn-row{display:flex;gap:6px;margin-bottom:6px;align-items:center} .kn-row>*{min-width:0}
.kn-l{display:block;font-size:12px;color:var(--fg-3);margin:8px 0 3px}
.kn-chip{display:inline-flex;gap:6px;align-items:center;background:var(--panel-2);border:1px solid var(--line);border-radius:14px;padding:3px 9px;margin:0 4px 4px 0;cursor:pointer}
.kn-chip .rl{color:var(--accent);font-size:12px}.kn-chip.in .rl{color:var(--crit)}
.kn-rel{display:flex;gap:6px;align-items:center;margin-bottom:5px} .kn-rel input{flex:1.1;min-height:32px;color:var(--accent)} .kn-rel a{flex:1.5;cursor:pointer;color:var(--fg);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.kn-crumb{font-size:12px;color:var(--fg-3);margin-bottom:6px} .kn-crumb a{color:var(--accent);cursor:pointer}
.kn-empty{padding:20px;color:var(--fg-3);text-align:center}
.kn-pv{background:var(--panel-2);border:1px solid var(--line);border-radius:10px;overflow:hidden;margin-bottom:4px}
.kn-pvi{position:relative;aspect-ratio:16/9;background:linear-gradient(135deg,#16305a,#071326);display:flex;align-items:center;justify-content:center;overflow:hidden}
.kn-pvi img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover} .kn-pvic{font-size:30px;opacity:.7}
.kn-play{position:absolute;width:50px;height:50px;border-radius:50%;background:#000a;color:#fff;display:flex;align-items:center;justify-content:center;font-size:20px;border:2px solid #fff8}
.kn-pvi[data-play]{cursor:pointer} .kn-pv iframe{width:100%;border:0;display:block;background:#000}
.kn-pvb{padding:7px 10px} .kn-pvb b{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap} .kn-pvb small{color:var(--fg-3);display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.kn-pv.slim .kn-pvi{aspect-ratio:auto;height:64px}
.kn-cbar{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:10px} .kn-cbar select{width:auto}
.kn-chp{border-radius:14px!important;min-height:30px!important;padding:3px 11px!important} .kn-chp.on{background:var(--accent)!important;color:var(--accent-ink)!important;font-weight:700}
.kn-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(235px,1fr));gap:10px}
.kn-card{background:var(--panel);border:1px solid var(--line);border-top:3px solid var(--tc);border-radius:12px;overflow:hidden;cursor:pointer;display:flex;flex-direction:column;transition:transform .15s,box-shadow .15s}
.kn-card:hover{transform:translateY(-3px);box-shadow:0 8px 26px color-mix(in srgb,var(--tc) 38%,transparent)} .kn-card.sel{outline:2px solid var(--fg)}
.kn-cth{height:110px;background:#02060f;overflow:hidden;position:relative} .kn-cth img{width:100%;height:100%;object-fit:cover;display:block}
.kn-cb{padding:9px 10px;display:flex;flex-direction:column;gap:5px;flex:1} .kn-cb small{color:var(--fg-3)} .kn-cb h4{margin:0;font-size:15px}
.kn-cb p{margin:0;color:var(--fg-2);font-size:13px;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.kn-bar2{height:5px;background:var(--panel-2);border-radius:3px;overflow:hidden} .kn-bar2 i{display:block;height:100%;background:var(--tc)}
.kn-tag{display:inline-block;font-size:11px;background:var(--panel-2);border-radius:9px;padding:0 7px;margin:0 3px 3px 0;color:var(--fg-3)}
.kn-mini{display:inline-flex;gap:4px;font-size:11px;background:var(--panel-2);border:1px solid var(--line);border-radius:10px;padding:1px 7px;margin:0 3px 3px 0;cursor:pointer} .kn-mini b{color:var(--accent);font-weight:600}
.kn-card.new{align-items:center;justify-content:center;border-style:dashed;min-height:140px;color:var(--fg-3)}
.kn-hc{position:fixed;z-index:80;width:270px;pointer-events:none;display:none;background:var(--panel);border:1px solid var(--tc,var(--accent));border-radius:14px;overflow:hidden;box-shadow:0 12px 40px #000b,0 0 28px color-mix(in srgb,var(--tc,#5EC8FF) 45%,transparent)}
.kn-hc.pin{pointer-events:auto} .kn-hc img{width:100%;height:120px;object-fit:cover;display:block} .kn-hb{padding:10px 12px;display:flex;flex-direction:column;gap:5px}
.kn-hb h4{margin:0;font-size:16px} .kn-hb small{color:var(--fg-3)} .kn-hb p{margin:0;font-size:13px;color:var(--fg-2);display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden}
.kn-hb .hr div{font-size:12px;color:var(--fg-2)} .kn-hb .hr b{color:var(--accent);font-weight:600}
.kn-so{display:none;position:absolute;left:0;top:46px;z-index:60;background:var(--panel);border:1px solid var(--accent);box-shadow:0 12px 40px #000a;overflow:auto;border-radius:12px;width:min(700px,100%);max-height:72vh}
.kn-so.show{display:block} .kn-so h3{margin:0;padding:10px 10px 4px;font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--fg-3)}
.kn-sr{padding:8px 10px;border-bottom:1px solid var(--line);cursor:pointer} .kn-sr:hover{background:var(--panel-2)} .kn-sr small{display:block;color:var(--fg-3)}
.kn-wr{display:flex;gap:10px;padding:9px 10px;border-bottom:1px solid var(--line)} .kn-wr img{width:64px;height:64px;object-fit:cover;border-radius:8px;flex:none} .kn-wr .wb{flex:1;min-width:0} .kn-wr .wb small{display:block;color:var(--fg-3)} .kn-wr .wb a{font-weight:600}
.kn-src{font-size:10px;border-radius:4px;padding:0 5px;background:var(--panel-2);color:var(--accent);margin-right:4px;text-transform:uppercase}
.kn-add{display:none;gap:6px;margin-top:6px;flex-wrap:wrap} .kn-add.show{display:flex} .kn-add select{flex:1;min-width:110px}
.kn mark{background:rgb(255 181 71 / .35);color:inherit;border-radius:3px}
@container (max-width:1100px){.kn-main{grid-template-columns:240px minmax(0,1fr)}#knItem{grid-column:1 / -1}.kn-main{height:auto}.kn-pane{max-height:70vh}.kn-stagebox{height:70vh}}
@container (max-width:700px){.kn-sub{display:flex}.kn-main{display:block}.kn-main>.kn-pane{display:none}.kn-main>.kn-pane.on{display:flex}.kn-main>#knTree.on,.kn-main>#knItem.on{display:block}.kn-stagebox{height:calc(100vh - 230px);min-height:420px}.kn-hc.pin{left:8px!important;right:8px;bottom:70px;top:auto!important;width:auto;max-height:55vh;overflow:auto}.kn-grid{grid-template-columns:repeat(auto-fill,minmax(160px,1fr))}.kn-hint{display:none!important}.kn-bar{flex-wrap:nowrap;overflow-x:auto}.kn-bar>*{flex:none}.kn-so{position:fixed;left:6px;right:6px;top:120px;bottom:70px;width:auto;max-height:none}}
`;
    document.head.append(s);
  }
  function shell() {
    if (A.built) return; const host = $('#knHost'); if (!host) return; css(); A.built = true;
    host.innerHTML = `<div class="kn">
 <div class="kn-top"><h2>Atlas</h2><button class="b sm" id="knNb" title="Notion mirror status">Notion …</button><input class="kn-q" id="knQ" type="search" placeholder="Search notes — and discover new things…" autocomplete="off">
  <button class="b" id="knRv" title="Review what is due">🔁 Review</button><button class="b" id="knIn" title="Orphans, hubs, suggestions">📊 Insights</button><button class="b" id="knCo" title="Your course, in learning order, built from this graph">🎓 Course</button><button class="b" id="knFs" title="Tiles in full screen: every card and its connections">⛶ Tiles full screen</button><button class="b" id="knCap" title="Quick capture to Inbox">⚡ Capture</button><button class="b" id="knUndo" title="Undo (Ctrl+Z)" disabled>↶</button><button class="b pri" id="knNew">＋ New</button><button class="b" id="knMenu" title="Export, backup, Notion mirror">⋯</button>
  <div class="kn-so" id="knSo"><div class="kn-ph"><b>Search</b><span id="knSq" style="color:var(--fg-3);font-size:12px"></span><button class="b sm" id="knSx">✕</button></div><div id="knSl"></div><div id="knSr"></div><div id="knSw"></div><div id="knSe"></div></div></div>
 <div class="kn-cats" id="knCats"></div>
 <div class="kn-sub" id="knSub"><button class="b on" data-p="tree">🌳 Tree</button><button class="b" data-p="explore">🕸 Explore</button><button class="b" data-p="item">📝 Item</button></div>
 <div class="kn-main">
  <section class="kn-pane on" id="knTree"></section>
  <section class="kn-pane kn-stagebox kn-stage v-2d" id="knStage">
   <div class="kn-bar"><div class="kn-seg" id="knSeg"><button data-v="2d">🕸 2D</button><button data-v="3d">🧊 3D</button><button data-v="cards">🗂 Cards</button><button data-v="tiles">▦ Tiles</button></div>
    <select id="knCb" title="Colour coding" style="width:auto"><option value="category">Colour: category (AI, System design, Cloud…)</option><option value="subcategory">Colour: subcategory (shades)</option><option value="type">Colour: type</option><option value="status">Colour: status</option><option value="progress">Colour: progress</option><option value="tag">Colour: tag</option><option value="custom">Colour: my colours</option></select><button class="b kn-c23" id="knFocus">Focus: all</button><button class="b kn-c23" id="knLbl">Labels: on</button><button class="b kn-c2" id="knFit">Fit</button>
    <button class="b kn-c3" id="knAuto">Auto-rotate: on</button><label class="kn-c3" style="font-size:12px;color:var(--fg-3)" title="Rotation speed">⟳ <input type="range" id="knSpd" min="0" max="4" step="0.1" value="1" style="width:100px"> <span id="knSpdV">1.0×</span></label>
    <button class="b kn-c3" id="knDir">⇄ direction</button><button class="b kn-c3" id="knFx">✨ FX: on</button></div>
   <div class="kn-view"><svg id="knSvg"></svg><canvas id="knCv"></canvas><div id="knCards"></div><div class="kn-hint">hover a node for its card · drag to rotate · scroll / pinch to zoom</div><div class="kn-legend" id="knLeg"></div></div>
  </section>
  <section class="kn-pane" id="knItem"></section>
 </div></div><div class="kn-hc" id="knHc"></div>`;
    wire();
  }

  /* ------------------------------------------------------------------ tree */
  const isDue = (x) => Core.isDue(x);
  /* ----- category chips: pick a main category, then (optionally) one of its subcategories ----- */
  if (window.LGSemantic) window.LGSemantic.onChange(() => { const b = $('#knSemT'); if (b) { const st = window.LGSemantic.status(); b.innerHTML = '🧠 ' + esc(window.LGSemantic.label().replace('Meaning search: ', 'Meaning: ')); b.classList.toggle('on', st.ready); } });
  function drawCats() { const el = $('#knCats'); if (!el) return; const f = A.filter; const cnt = new Map(), scnt = new Map();
    A.items.forEach((x) => { const c = cls(x); cnt.set(c.cat, (cnt.get(c.cat) || 0) + 1); const k = c.sub || c.cat; scnt.set(k, (scnt.get(k) || 0) + 1); });
    const chip = (key, label, color, n, on, attr) => `<button class="kn-cc ${on ? 'on' : ''}" ${attr}="${esc(key)}" style="--cc:${color}"><i></i>${esc(label)}${n != null ? ` <span>${n}</span>` : ''}</button>`;
    let h = `<div class="kn-crow">${chip('', 'All', 'var(--fg-3)', A.items.length, !f.cat, 'data-fc')}${A.tax.cats.filter((c) => cnt.has(c.id) || f.cat === c.id).map((c) => chip(c.id, c.name, c.color, cnt.get(c.id) || 0, f.cat === c.id, 'data-fc')).join('')}<button class="kn-cc kn-ccm" id="knCatM" title="Add, rename and recolour categories">⚙ Categories</button></div>`;
    const cat = f.cat && A.tax.cats.find((c) => c.id === f.cat);
    if (cat) { const subs = cat.subs.filter((x) => scnt.has(x.id) || f.sub === x.id); const gen = scnt.get(cat.id) || 0;
      h += `<div class="kn-crow kn-csub">${chip('', 'All of ' + cat.name, cat.color, cnt.get(cat.id) || 0, !f.sub, 'data-fs')}${subs.map((x) => chip(x.id, x.name, A.tax.node.get(x.id).color, scnt.get(x.id) || 0, f.sub === x.id, 'data-fs')).join('')}${gen ? `<span class="kn-cnote">${gen} in ${esc(cat.name)} without a subcategory</span>` : ''}</div>`; }
    el.innerHTML = h;
    $$('[data-fc]', el).forEach((b) => b.onclick = () => setFilter(b.dataset.fc, ''));
    $$('[data-fs]', el).forEach((b) => b.onclick = () => setFilter(A.filter.cat, b.dataset.fs));
    $('#knCatM', el).onclick = catsModal; }
  function setFilter(cat, sub) { A.filter = { cat: cat || '', sub: (cat && sub) || '' }; LS.set('knFilter', A.filter); drawAll(); if (FS) { layoutFull(false); drawFull(); fitFull(); } }

  /* ----- manage categories (stored in the cloud doc meta/atlasTaxonomy; never touches items) ----- */
  function catsModal() {
    const draft = JSON.parse(JSON.stringify(A.tax.cats)); const used = new Map(); A.items.forEach((x) => { if (x.meta.domain) used.set(x.meta.domain, (used.get(x.meta.domain) || 0) + 1); });
    const sid = (name, pre) => { let b = (pre + Core.slug(name || 'new')).slice(0, 34); let id = b, n = 2; const all = new Set(draft.flatMap((c) => [c.id, ...c.subs.map((x) => x.id)])); while (all.has(id)) id = b + '-' + n++; return id; };
    const draw = () => { $('#knCmB').innerHTML = draft.map((c, ci) => { const sh = Core.shades(c.color, c.subs.length);
      return `<div class="kn-cm" style="--cc:${c.color}"><div class="kn-row"><input type="color" value="${c.color}" data-cc="${ci}" title="Category colour"><input value="${esc(c.name)}" data-cn="${ci}" placeholder="Category name" style="font-weight:700"><button class="b sm" data-cu="${ci}" title="Move up" ${ci ? '' : 'disabled'}>↑</button><button class="b sm dng" data-cd="${ci}" title="Remove category">✕</button></div>
        <input value="${esc((c.keywords || []).join(', '))}" data-ck="${ci}" placeholder="Extra keywords for this category (comma separated)" style="margin:4px 0;font-size:12.5px">
        ${c.subs.map((x, si) => `<div class="kn-row kn-cms"><input type="color" value="${x.color || sh[si]}" data-sc="${ci}.${si}" title="Subcategory colour (shade of the category unless you change it)"><input value="${esc(x.name)}" data-sn="${ci}.${si}" placeholder="Subcategory"><input value="${esc((x.keywords || []).join(', '))}" data-sk="${ci}.${si}" placeholder="keywords…" style="font-size:12.5px"><button class="b sm dng" data-sd="${ci}.${si}" title="Remove subcategory">✕</button></div>`).join('')}
        <button class="b sm" data-sa="${ci}">＋ Subcategory</button></div>`; }).join('') + '<button class="b" id="knCmAdd">＋ Main category</button>';
      const P = (v) => v.split('.').map(Number), kws = (v) => v.split(',').map((t) => t.trim()).filter(Boolean);
      $$('[data-cc]').forEach((e) => e.oninput = () => { draft[+e.dataset.cc].color = e.value.toUpperCase(); draft[+e.dataset.cc].subs.forEach((x) => { if (x._auto !== false) delete x.color; }); draw(); });
      $$('[data-cn]').forEach((e) => e.oninput = () => { draft[+e.dataset.cn].name = e.value; });
      $$('[data-ck]').forEach((e) => e.oninput = () => { draft[+e.dataset.ck].keywords = kws(e.value); });
      $$('[data-sc]').forEach((e) => e.oninput = () => { const [a, b] = P(e.dataset.sc); draft[a].subs[b].color = e.value.toUpperCase(); draft[a].subs[b]._auto = false; });
      $$('[data-sn]').forEach((e) => e.oninput = () => { const [a, b] = P(e.dataset.sn); draft[a].subs[b].name = e.value; });
      $$('[data-sk]').forEach((e) => e.oninput = () => { const [a, b] = P(e.dataset.sk); draft[a].subs[b].keywords = kws(e.value); });
      $$('[data-sa]').forEach((e) => e.onclick = () => { const c = draft[+e.dataset.sa]; c.subs.push({ id: sid('sub', 'u-'), name: '', keywords: [] }); draw(); });
      $$('[data-sd]').forEach((e) => e.onclick = () => { const [a, b] = P(e.dataset.sd); const x = draft[a].subs[b]; if (x.id === 'other') return toast('“Other” is needed for unmatched items'); const n = used.get(x.id) || 0; if (n && !confirm(`${n} item(s) were put in “${x.name}” by hand. They will be re-sorted automatically (nothing is deleted). Remove it?`)) return; draft[a].subs.splice(b, 1); draw(); });
      $$('[data-cd]').forEach((e) => e.onclick = () => { const c = draft[+e.dataset.cd]; if (c.subs.some((x) => x.id === 'other')) return toast('This category holds “Other”; rename it instead'); const n = [c.id, ...c.subs.map((x) => x.id)].reduce((a, id) => a + (used.get(id) || 0), 0); if (!confirm(`Remove “${c.name}” and its ${c.subs.length} subcategories?${n ? `\n${n} item(s) placed here by hand will be re-sorted automatically.` : ''} Nothing is deleted.`)) return; draft.splice(+e.dataset.cd, 1); draw(); });
      $$('[data-cu]').forEach((e) => e.onclick = () => { const i = +e.dataset.cu; [draft[i - 1], draft[i]] = [draft[i], draft[i - 1]]; draw(); });
      $('#knCmAdd').onclick = () => { draft.push({ id: sid('cat', 'c-'), name: 'New category', color: Core.PALETTE[draft.length % Core.PALETTE.length][1], subs: [], keywords: [] }); draw(); }; };
    K.openModal(`<h3>Categories</h3><div style="font-size:12.5px;color:var(--fg-3)">Main categories and their subcategories. Subcategories are shades of their category’s colour. Items are sorted automatically from their words (plus your keywords), or by hand in the item editor.</div><div id="knCmB" class="kn" style="gap:10px"></div>
      <div class="kn-row" style="justify-content:space-between;flex-wrap:wrap"><button class="b" id="knCmR">Reset to defaults</button><div class="kn-row"><button class="b" id="knCmX">Cancel</button><button class="b pri" id="knCmS">Save</button></div></div>`, () => {
      draw(); $('#knCmX').onclick = () => K.closeModal();
      $('#knCmR').onclick = () => { if (!confirm('Go back to the built-in categories? Your items are not changed.')) return; del('meta', 'atlasTaxonomy'); K.closeModal(); toast('Default categories restored'); };
      $('#knCmS').onclick = () => { const cats = draft.map((c) => ({ id: c.id, name: (c.name || '').trim() || 'Untitled', color: c.color, keywords: c.keywords || [], subs: c.subs.filter((x) => (x.name || '').trim()).map((x) => ({ id: x.id, name: x.name.trim(), keywords: x.keywords || [], ...(x._auto === false && x.color ? { color: x.color } : {}) })) }));
        put('meta', 'atlasTaxonomy', { cats, v: 1 }); K.closeModal(); toast('Categories saved — they sync to your other devices'); };
    }); }

  function drawTree() {
    const p = $('#knTree'); const anyC = Object.values(A.collapsed).some(Boolean);
    const keep = A.filter.cat ? (() => { const s = new Set(); A.items.forEach((x) => { if (passF(x)) { s.add(x.id); Core.pathOf(A.items, x.id).forEach((a) => s.add(a.id)); } }); return s; })() : null;
    const node = (x) => { if (keep && !keep.has(x.id)) return ''; const k = kids(x.id), open = !A.collapsed[x.id] || !!keep;
      return `<div><div class="kn-tn ${A.sel === x.id ? 'sel' : ''} ${keep && !passF(x) ? 'kn-ctx' : ''}" data-id="${esc(x.id)}" draggable="true"><span class="kn-tg" data-tg="${esc(x.id)}">${k.length ? (open ? '▾' : '▸') : '·'}</span><span class="kn-dot" style="background:${colr(x)}"></span><span class="kn-tt">${esc(x.title)}</span>${x.meta.pinned ? '<span style="color:var(--warn)">★</span>' : ''}${Core.relationCount(A.items, x.id) ? `<span class="kn-xl" title="cross-links">⇄ ${Core.relationCount(A.items, x.id)}</span>` : ''}</div>${k.length && open ? `<div class="kn-kids">${k.map(node).join('')}</div>` : ''}</div>`; };
    p.innerHTML = `<div class="kn-ph"><b>Hierarchy</b><button class="b sm" id="knExp">${anyC ? 'Expand all' : 'Collapse all'}</button></div><div class="kn-sec">${kids(null).map(node).join('') || '<div class="kn-empty">No items yet.<br>Press ＋ New or ⚡ Capture,<br>or start from what you already track:<br><br><button class="b pri" id="knBrain">🧠 Start from my Brain</button></div>'}<div class="kn-root" id="knRoot">⤴ Drag an item here to move it to top level</div></div>`;
    let drag = null;
    $$('.kn-tn', p).forEach((e) => {
      e.onclick = (ev) => { const tg = ev.target.closest('[data-tg]'); if (tg && kids(tg.dataset.tg).length) { A.collapsed[tg.dataset.tg] = !A.collapsed[tg.dataset.tg]; LS.set('knCollapsed', A.collapsed); drawTree(); return; } select(e.dataset.id, true); };
      e.ondragstart = (ev) => { drag = e.dataset.id; ev.dataTransfer.setData('text/plain', drag); ev.dataTransfer.effectAllowed = 'move'; };
      e.ondragover = (ev) => { if (drag && Core.canMove(A.items, drag, e.dataset.id).ok) { ev.preventDefault(); e.classList.add('dz'); } };
      e.ondragleave = () => e.classList.remove('dz');
      e.ondrop = (ev) => { ev.preventDefault(); e.classList.remove('dz'); moveTo(drag, e.dataset.id); };
    });
    const rd = $('#knRoot', p); rd.ondragover = (ev) => { if (drag) { ev.preventDefault(); rd.classList.add('dz'); } }; rd.ondragleave = () => rd.classList.remove('dz'); rd.ondrop = (ev) => { ev.preventDefault(); moveTo(drag, null); };
    const bb = $('#knBrain', p); if (bb) bb.onclick = startFromBrain;
    $('#knExp', p).onclick = () => { if (anyC) A.collapsed = {}; else A.items.forEach((x) => { if (kids(x.id).length) A.collapsed[x.id] = true; }); LS.set('knCollapsed', A.collapsed); drawTree(); };
  }
  function moveTo(id, parent) {
    try { const patches = Core.moveItem(A.items, id, parent); if (!patches.length) return; if (parent) { A.collapsed[parent] = false; LS.set('knCollapsed', A.collapsed); } editMany(patches, 'move'); toast('Moved'); drawAll(); }
    catch (e) { toast(e.message); }
  }
  function select(id, goItem) {
    A.sel = id; drawTree(); drawItem(true); afterSelect(); if (goItem && narrow()) pane('item');
  }
  function afterSelect() { if (A.view === 'cards') drawCards(); else if (A.view === '2d') { if (A.focus) drawGraph(true); else glow(); } }
  function pane(p) { A.pane = p; const m = { tree: '#knTree', explore: '#knStage', item: '#knItem' }; $$('.kn-main>.kn-pane').forEach((e) => e.classList.toggle('on', '#' + e.id === m[p])); $$('#knSub button').forEach((b) => b.classList.toggle('on', b.dataset.p === p)); hideHc(); if (p === 'explore') setTimeout(() => { if (A.view === '2d') fit(); else if (A.view === '3d') start3(); }, 50); }

  /* ------------------------------------------------------------------ editor */
  function drawItem(force) {
    const p = $('#knItem'); const x = get(A.sel);
    if (!force && p.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return; // never steal focus while typing
    if (!x) { p.innerHTML = '<div class="kn-empty">Select an item from the tree, graph or cards.<br><br><button class="b pri" id="knE0">＋ New top-level item</button></div>'; $('#knE0').onclick = () => addItem(null); return; }
    const desc = Core.descendantIds(A.items, x.id); const opts = Core.flat(A.items).filter((o) => o.id !== x.id && !desc.has(o.id));
    const labels = [...new Set(A.items.flatMap((i) => i.rels.map((r) => r.label)).concat(['see also', 'prerequisite for', 'depends on', 'applied in', 'contrasts with', 'inspired by', 'explained by']))];
    const topic = x.topicRef ? C('topics').get(x.topicRef) : null; const topics = [...C('topics').values()].filter((t) => !t.hidden).sort((a, b) => String(a.title).localeCompare(String(b.title)));
    const nlinks = Core.urlsIn(x.notes).filter((u) => !x.links.some((l) => l.url === u));
    const inc = Core.incoming(A.items, x.id);
    const guide = window.LGGuide ? window.LGGuide.card(x.topicRef, x.id) : '';
    p.innerHTML = `<div class="kn-ph"><b>Item</b><button class="b sm" id="knStar" title="Pin">${x.meta.pinned ? '★' : '☆'}</button><button class="b sm" id="knChild">＋ Child</button><button class="b sm dng" id="knDel">Delete</button></div>
<div class="kn-sec"><div class="kn-crumb">${Core.pathOf(A.items, x.id).map((a) => `<a data-go="${esc(a.id)}">${esc(a.title)}</a>`).join(' › ')}</div>
 <div style="font-size:11px;color:var(--fg-3)">ID <code>${esc(x.id)}</code> · stable; never changes when moved or renamed</div>${guide}
 <label class="kn-l">Title</label><input id="knT" value="${esc(x.title)}" maxlength="300">
 <div class="kn-row"><div style="flex:1"><label class="kn-l">Type</label><select id="knTy">${Core.TYPES.map((k) => `<option value="${k}" ${x.type === k ? 'selected' : ''}>${TYPE_NAME[k]}</option>`).join('')}</select></div><div style="flex:1"><label class="kn-l">Status</label><select id="knSt">${Core.STATUSES.map((s) => `<option ${x.meta.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></div></div>
 <label class="kn-l">Category › subcategory</label><select id="knDom"><option value="">Auto — ${esc(clsName(Core.classify(A.map, { ...x, meta: { ...x.meta, domain: '' } }, A.tax)))}</option>${A.tax.cats.map((c) => `<optgroup label="${esc(c.name)}"><option value="${esc(c.id)}" ${x.meta.domain === c.id ? 'selected' : ''}>${esc(c.name)} (whole category)</option>${c.subs.map((y) => `<option value="${esc(y.id)}" ${x.meta.domain === y.id ? 'selected' : ''}>${esc(c.name)} › ${esc(y.name)}</option>`).join('')}</optgroup>`).join('')}</select>
 <label class="kn-l">Colour <span style="color:var(--fg-3)">(shown when “Colour: my colours” is selected)</span></label><div class="kn-row" style="flex-wrap:wrap">${Core.PALETTE.map(([n, c]) => `<button class="b sm" data-col="${c}" title="${n}" style="width:28px;min-height:28px;padding:0;background:${c};${x.meta.color === c ? 'outline:2px solid var(--fg);' : ''}border-color:var(--line)"></button>`).join('')}<button class="b sm" data-col="" title="Automatic (use the type colour)">Auto</button></div>
 <label class="kn-l">Parent (its one place in the tree)</label><select id="knP"><option value="">— top level —</option>${opts.map((o) => `<option value="${esc(o.id)}" ${x.parent === o.id ? 'selected' : ''}>${esc(Core.pathOf(A.items, o.id).map((a) => a.title).join(' › '))}</option>`).join('')}</select>
 <label class="kn-l">Progress: <span id="knPv">${x.meta.progress}</span>%</label><input id="knPr" type="range" min="0" max="100" value="${x.meta.progress}">
 <label class="kn-l">Tags (comma separated)</label><input id="knTg" value="${esc(x.meta.tags.join(', '))}">
 <div class="kn-row" style="margin-top:8px"><div style="flex:1;font-size:12px;color:var(--fg-3)">Last reviewed: ${x.meta.reviewed ? new Date(x.meta.reviewed).toLocaleDateString() : 'never'}${isDue(x) ? ' · <span style="color:var(--warn)">🔁 due</span>' : ''}</div><button class="b sm" id="knRev">✓ Mark reviewed</button></div>
 <label class="kn-l">Notes <span>(URLs you paste here get a preview below)</span></label><textarea id="knN">${esc(x.notes)}</textarea><div id="knNl">${nlinks.map((u, i) => `<div style="margin-top:6px">${pvCard(u, '', true)}<button class="b sm" data-ns="${i}">＋ Save to links</button></div>`).join('')}</div></div>
<div class="kn-sec"><h3>Linked Galaxy topic (read-only)</h3>${topic ? `<div class="kn-row"><div style="flex:1"><b>${esc(topic.title)}</b><div style="font-size:12px;color:var(--fg-3)">${esc(topic.status || '')}${topic.level != null ? ' · level ' + esc(topic.level) : ''} — owned by the Brain; Atlas never edits it</div></div><button class="b sm" id="knTo">Open</button><button class="b sm" id="knTu">Unlink</button></div>` : `<div class="kn-row"><select id="knTs"><option value="">Pick an existing topic to point at…</option>${topics.map((t) => `<option value="${esc(t.id)}">${esc(t.title)}</option>`).join('')}</select><button class="b sm" id="knTl">Link</button></div>`}</div>
<div class="kn-sec"><h3>Links & resources (YouTube, Instagram, articles, anything)</h3>
 ${x.links.map((l, i) => `<div style="margin-bottom:10px"><div class="kn-row"><input data-ll="${i}" value="${esc(l.label)}" placeholder="label (optional)"><input data-lu="${i}" value="${esc(l.url)}" placeholder="https://"><button class="b sm" data-ld="${i}">✕</button></div>${pvCard(l.url, l.label)}</div>`).join('') || '<div style="color:var(--fg-3);margin-bottom:6px">None yet</div>'}
 <div class="kn-row"><input id="knLn" placeholder="Paste a YouTube / Instagram / any link…"><button class="b pri" id="knLa">Add</button></div></div>
<div class="kn-sec"><h3>Relationships (labelled cross-links)</h3><div style="color:var(--fg-3);font-size:12px;margin-bottom:4px">This item → others (edit the label inline)</div>
 ${x.rels.map((r, i) => `<div class="kn-rel"><input data-rl="${i}" list="knDl" value="${esc(r.label)}"><a data-go="${esc(r.to)}">→ ${esc(get(r.to) ? get(r.to).title : '(not synced yet)')}</a><button class="b sm" data-rd="${i}">✕</button></div>`).join('') || '<div style="color:var(--fg-3);margin-bottom:6px">none</div>'}
 <div style="color:var(--fg-3);font-size:12px;margin:8px 0 4px">Others → this item</div><div>${inc.map((r) => `<span class="kn-chip in" data-go="${esc(r.from)}">${esc(get(r.from).title)} <span class="rl">${esc(r.label)}</span> → this</span>`).join('') || '<span style="color:var(--fg-3)">none</span>'}</div>
 <div class="kn-row" style="margin-top:8px"><select id="knRt">${Core.flat(A.items).filter((o) => o.id !== x.id).map((o) => `<option value="${esc(o.id)}">${esc(o.title)}</option>`).join('')}</select><input id="knRl" list="knDl" placeholder="label e.g. see also"><datalist id="knDl">${labels.map((l) => `<option value="${esc(l)}">`).join('')}</datalist></div>
 <div class="kn-row"><label style="flex:1;font-size:12px;color:var(--fg-3)"><input type="checkbox" id="knRm"> also link back (mutual)</label><button class="b pri" id="knRa">Add relationship</button></div></div>
${(() => { const sg = Core.suggestLinks(A.items, x.id); return sg.length ? `<div class="kn-sec"><h3>Suggested links</h3>${sg.map((g) => `<div class="kn-row"><div style="flex:1;min-width:0"><a data-go="${esc(g.id)}" style="cursor:pointer">${esc(get(g.id).title)}</a><div style="font-size:12px;color:var(--fg-3)">${esc(g.why)}</div></div><button class="b sm" data-sg="${esc(g.id)}">＋ see also</button></div>`).join('')}</div>` : ''; })()}
<div class="kn-sec"><h3>Resources</h3><div style="font-size:12px;color:var(--fg-3)">Claude Code searches the web and YouTube for real resources and attaches them here (existing links are never removed).${x.meta.researched ? ' Last researched ' + ago(new Date(x.meta.researched).toISOString()) + '.' : ''}</div><div class="kn-row" style="margin-top:6px"><button class="b" id="knRes">🔎 Find resources with Claude</button></div></div>
<div class="kn-sec"><h3>Children (${kids(x.id).length})</h3>${kids(x.id).map((k) => `<span class="kn-chip" data-go="${esc(k.id)}"><span class="kn-dot" style="background:${colr(k)}"></span>${esc(k.title)}</span>`).join('') || '<span style="color:var(--fg-3)">none</span>'}</div>`;
    const live = (sel, fn) => $(sel).addEventListener('input', (e) => { fn(e.target.value); });
    live('#knT', (v) => { edit(x.id, { title: v.slice(0, 300) || 'Untitled' }, { burst: true }); drawTree(); relabel(); });
    live('#knN', (v) => edit(x.id, { notes: v }, { burst: true }));
    $('#knN').addEventListener('change', () => drawItem(true));
    live('#knTg', (v) => edit(x.id, { meta: { ...get(x.id).meta, tags: v.split(',').map((s) => s.trim()).filter(Boolean) } }, { burst: true }));
    $('#knPr').oninput = (e) => { $('#knPv').textContent = e.target.value; edit(x.id, { meta: { ...get(x.id).meta, progress: +e.target.value } }, { burst: true }); };
    $('#knTy').onchange = (e) => { edit(x.id, { type: e.target.value }); drawAll(); };
    $('#knSt').onchange = (e) => edit(x.id, { meta: { ...get(x.id).meta, status: e.target.value } });
    $('#knP').onchange = (e) => moveTo(x.id, e.target.value || null);
    $('#knDom', p).onchange = (e) => { edit(x.id, { meta: { ...get(x.id).meta, domain: e.target.value } }); drawAll(); };
    $$('[data-col]', p).forEach((b) => b.onclick = () => { edit(x.id, { meta: { ...get(x.id).meta, color: b.dataset.col } }); if (b.dataset.col && A.colorBy !== 'custom') { A.colorBy = 'custom'; LS.set('knColorBy', 'custom'); $('#knCb').value = 'custom'; toast('Showing your own colours'); } drawAll(); });
    $('#knStar').onclick = () => { edit(x.id, { meta: { ...get(x.id).meta, pinned: !get(x.id).meta.pinned } }); drawAll(); };
    $('#knRev').onclick = () => { edit(x.id, { meta: { ...get(x.id).meta, reviewed: Date.now() } }); toast('Marked reviewed'); drawAll(); };
    $$('[data-ns]', p).forEach((b) => b.onclick = () => { edit(x.id, { links: [...get(x.id).links, { label: '', url: nlinks[+b.dataset.ns] }] }); drawAll(); toast('Saved to links'); });
    $$('[data-ll]', p).forEach((i) => i.oninput = (e) => { const l = get(x.id).links.map((q, n) => (n === +i.dataset.ll ? { ...q, label: e.target.value } : q)); edit(x.id, { links: l }, { burst: true }); });
    $$('[data-lu]', p).forEach((i) => i.onchange = (e) => { const u = e.target.value.trim(); if (!Core.isUrl(u)) return toast('That is not a web link (needs http:// or https://)'); edit(x.id, { links: get(x.id).links.map((q, n) => (n === +i.dataset.lu ? (({ desc, text, tk, ...keep }) => ({ ...keep, url: u }))(q) : q)) }); drawAll(); });
    $$('[data-ld]', p).forEach((b) => b.onclick = () => { edit(x.id, { links: get(x.id).links.filter((_, n) => n !== +b.dataset.ld) }); drawAll(); });
    const addLink = () => { let u = $('#knLn').value.trim(); if (!u) return; if (!/^https?:\/\//i.test(u)) u = 'https://' + u; if (!Core.isUrl(u)) return toast('That does not look like a link'); edit(x.id, { links: [...get(x.id).links, { label: '', url: u }] }); drawAll(); toast('Link added'); };
    $('#knLa').onclick = addLink; $('#knLn').onkeydown = (e) => { if (e.key === 'Enter') addLink(); };
    $$('[data-rl]', p).forEach((i) => i.oninput = (e) => { edit(x.id, { rels: get(x.id).rels.map((r, n) => (n === +i.dataset.rl ? { ...r, label: e.target.value.slice(0, 80) } : r)) }, { burst: true }); relabelEdges(); });
    $$('[data-rd]', p).forEach((b) => b.onclick = () => { edit(x.id, { rels: get(x.id).rels.filter((_, n) => n !== +b.dataset.rd) }); drawAll(); });
    $('#knRa').onclick = () => { try { const pp = Core.addRelation(A.items, x.id, $('#knRt').value, $('#knRl').value, { mutual: $('#knRm').checked }); if (!pp.length) return toast('Already linked'); editMany(pp, 'link'); drawAll(); } catch (e) { toast(e.message); } };
    $$('[data-go]', p).forEach((e) => e.onclick = () => select(e.dataset.go, true));
    $('#knChild').onclick = () => addItem(x.id);
    $('#knRes', p).onclick = async () => { try { const ok = await window.LG.GH.runWorkflow('atlas-research.yml', { scope: x.id }); toast(ok ? 'Claude is researching “' + x.title + '”. New resources appear here in a few minutes.' : 'Add a GitHub token in ⚡ App → Builder to start it from here (opened the Actions page instead).'); } catch (e) { toast('Could not start: ' + e.message); } };
    $$('[data-sg]', p).forEach((b) => b.onclick = () => { try { editMany(Core.addRelation(A.items, x.id, b.dataset.sg, 'see also'), 'link'); drawAll(); toast('Linked — rename the label below if you like'); } catch (e) { toast(e.message); } });
    $('#knDel').onclick = () => { const n = kids(x.id).length; if (!confirm(`Delete "${x.title}"?${n ? `\n${n} child item(s) will move up one level.` : ''}\nCross-links to it are removed. You can Undo.`)) return; remove(x.id); drawAll(); toast('Deleted — ↶ to undo'); };
    if (topic) { $('#knTo').onclick = () => window.LGBrain && window.LGBrain.open && window.LGBrain.open(x.topicRef); $('#knTu').onclick = () => { edit(x.id, { topicRef: null }); drawItem(true); }; }
    else if ($('#knTl')) $('#knTl').onclick = () => { const v = $('#knTs').value; if (v) { edit(x.id, { topicRef: v }); drawItem(true); } };
  }
  function addItem(parent, fields = {}) {
    const it = create({ title: 'New item', type: 'topic', parent: parent || null, order: kids(parent || null).length, ...fields });
    if (parent) { A.collapsed[parent] = false; LS.set('knCollapsed', A.collapsed); }
    closeSearch(); $('#knQ').value = ''; A.q = ''; A.sel = it.id; drawAll(); if (narrow()) pane('item'); setTimeout(() => { const f = $('#knT'); f && f.select(); }, 60); return it;
  }

  /* ------------------------------------------------------------------ 2D graph (SVG force layout) */
  const NS = 'http://www.w3.org/2000/svg'; const G = { nodes: [], by: {}, edges: [], nEls: [], eEls: [], v: { x: 0, y: 0, k: 1 }, raf: 0, alpha: 0, moved: false };
  const svgEl = (n, a = {}, p) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); p && p.append(e); return e; };
  function visible() { const v = visibleFocus(); if (!A.filter.cat) return v; const f = new Set(A.items.filter(passF).map((x) => x.id)); if (A.sel) f.add(A.sel); return v ? new Set([...v].filter((id) => f.has(id))) : f; }
  function visibleFocus() { if (!A.focus || !A.sel || !get(A.sel)) return null; const v = new Set([A.sel]), x = get(A.sel); x.rels.forEach((r) => v.add(r.to)); Core.incoming(A.items, x.id).forEach((r) => v.add(r.from)); if (x.parent) v.add(x.parent); kids(x.id).forEach((k) => v.add(k.id)); return v; }
  function edgesFor(items, byId) { const out = []; items.forEach((x) => { if (x.parent && byId[x.parent]) out.push({ a: x.parent, b: x.id, t: 'h' }); x.rels.forEach((r) => { if (byId[r.to]) out.push({ a: x.id, b: r.to, t: 'x', l: r.label }); }); return 0; }); return out; }
  function drawGraph(reheat = true) {
    if (A.view !== '2d') return; const svg = $('#knSvg'); const vs = visible(); const items = A.items.filter((x) => !vs || vs.has(x.id));
    const old = G.by; G.by = {};
    G.nodes = items.map((x) => { const n = old[x.id] || { x: (Math.random() - .5) * 300, y: (Math.random() - .5) * 300, vx: 0, vy: 0 }; n.id = x.id; G.by[x.id] = n; return n; });
    G.edges = edgesFor(items, G.by);
    svg.innerHTML = `<defs><marker id="knAr" viewBox="0 0 10 10" refX="22" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#c58cff"/></marker></defs>`;
    const gv = svgEl('g', {}, svg); G.gv = gv;
    G.eEls = G.edges.map((e) => { const g = svgEl('g', {}, gv); const ln = svgEl('line', e.t === 'h' ? { stroke: '#3d6a99', 'stroke-width': 1.6 } : { stroke: '#c58cff', 'stroke-width': 1.4, 'stroke-dasharray': '5 4', 'marker-end': 'url(#knAr)' }, g); const tx = e.t === 'x' && A.lbl ? svgEl('text', { fill: '#e0c4ff', 'font-size': 10, 'text-anchor': 'middle', 'paint-order': 'stroke', stroke: '#02060f', 'stroke-width': 3 }, g) : null; if (tx) tx.textContent = e.l; return { ln, tx, e }; });
    G.nEls = G.nodes.map((n) => { const x = get(n.id); const g = svgEl('g', { style: 'cursor:pointer' }, gv); const r = x.parent ? 8 + Math.min(6, kids(x.id).length * 1.5) : 14;
      svgEl('circle', { r, fill: colr(x), stroke: n.id === A.sel ? '#fff' : '#02060f', 'stroke-width': n.id === A.sel ? 3 : 1.5 }, g);
      const t = svgEl('text', { y: r + 12, 'text-anchor': 'middle', fill: '#E6F4FF', 'font-size': 11, 'paint-order': 'stroke', stroke: '#02060f', 'stroke-width': 3 }, g); t.textContent = x.title.slice(0, 26);
      g.addEventListener('pointerdown', (ev) => nodeDown(ev, n));
      g.addEventListener('pointerenter', (ev) => { if (ev.pointerType === 'mouse' && !G.drag) showHc(n.id, ev.clientX, ev.clientY); });
      g.addEventListener('pointermove', (ev) => { if (ev.pointerType === 'mouse' && !G.drag) showHc(n.id, ev.clientX, ev.clientY); });
      g.addEventListener('pointerleave', hideHc); return { g, n }; });
    legend(); if (reheat) { G.alpha = 1; loop(); } else paint();
  }
  function relabel() { if (A.view === '2d') G.nEls.forEach(({ g, n }) => { const x = get(n.id); if (x) g.querySelector('text').textContent = x.title.slice(0, 26); }); }
  function relabelEdges() { if (A.view !== '2d') return; G.eEls.forEach(({ tx, e }) => { if (tx && e.t === 'x') { const a = get(e.a), r = a && a.rels.find((q) => q.to === e.b); if (r) tx.textContent = r.label; } }); }
  function catLegend(m, list) { const by = new Map(); (list || A.items.filter(passF)).forEach((x) => { const c = cls(x); if (!by.has(c.cat)) by.set(c.cat, new Map()); const k = c.sub || c.cat; by.get(c.cat).set(k, (by.get(c.cat).get(k) || 0) + 1); });
    return A.tax.cats.filter((c) => by.has(c.id)).map((c) => { const subs = by.get(c.id), n = [...subs.values()].reduce((a, b) => a + b, 0);
      return m === 'category' ? `<span><i style="background:${c.color}"></i>${esc(c.name)} · ${n}</span>` : `<span style="color:${c.color};font-weight:700">${esc(c.name)}:</span>` + [...subs].map(([k, v]) => { const nd = A.tax.node.get(k); return `<span><i style="background:${nd.color}"></i>${esc(nd.general ? 'general' : nd.name)} · ${v}</span>`; }).join(''); }).join(''); }
  function legend() { const L = $('#knLeg'); const m = A.colorBy; let h = '';
    if (m === 'category' || m === 'subcategory') h = catLegend(m);
    else if (m === 'type' || m === 'custom') h = Object.entries(TYPE_NAME).map(([k, v]) => `<span><i style="background:${COL[k]}"></i>${v}</span>`).join('') + (m === 'custom' ? '<span>(own colour wins)</span>' : '');
    else if (m === 'status') h = Object.entries(Core.STATUS_COLORS).map(([k, c]) => `<span><i style="background:${c}"></i>${k}</span>`).join('');
    else if (m === 'progress') h = '<span style="display:flex;align-items:center;gap:6px">0% <i style="width:90px;height:8px;border-radius:4px;margin:0;background:linear-gradient(90deg,#E34B5E,#E6C84A,#4BD98E)"></i> 100%</span>';
    else { const seen = new Map(); A.items.forEach((x) => { if (x.meta.tags[0] && !seen.has(x.meta.tags[0])) seen.set(x.meta.tags[0], colr(x)); }); h = [...seen].slice(0, 8).map(([t, c]) => `<span><i style="background:${c}"></i>#${esc(t)}</span>`).join('') || '<span>(no tags yet — colour follows the first tag)</span>'; }
    L.innerHTML = h + '<span>— hierarchy</span><span style="color:#c58cff">- - → labelled link</span>'; }
  function tick() { const N = G.nodes, a = G.alpha;
    for (let i = 0; i < N.length; i++) for (let j = i + 1; j < N.length; j++) { let dx = N[j].x - N[i].x, dy = N[j].y - N[i].y; const d2 = dx * dx + dy * dy + .01, d = Math.sqrt(d2), f = 6000 / d2 * a; dx /= d; dy /= d; N[i].vx -= dx * f; N[i].vy -= dy * f; N[j].vx += dx * f; N[j].vy += dy * f; }
    G.edges.forEach((e) => { const A_ = G.by[e.a], B = G.by[e.b]; let dx = B.x - A_.x, dy = B.y - A_.y; const d = Math.sqrt(dx * dx + dy * dy) + .01, L = e.t === 'h' ? 85 : 160, f = (d - L) * (e.t === 'h' ? .06 : .015) * a; dx /= d; dy /= d; A_.vx += dx * f; A_.vy += dy * f; B.vx -= dx * f; B.vy -= dy * f; });
    N.forEach((n) => { n.vx -= n.x * .004 * a; n.vy -= n.y * .004 * a; if (n.fx != null) { n.x = n.fx; n.y = n.fy; n.vx = n.vy = 0; } n.x += n.vx; n.y += n.vy; n.vx *= .6; n.vy *= .6; }); G.alpha *= .985; }
  function loop() { cancelAnimationFrame(G.raf); const step = () => { if (A.view !== '2d') return; tick(); paint(); if (G.alpha > .02 || G.drag) G.raf = requestAnimationFrame(step); else if (!G.moved) fit(); }; G.raf = requestAnimationFrame(step); }
  function paint() { if (!G.gv) return; const v = G.v; G.gv.setAttribute('transform', `translate(${v.x},${v.y}) scale(${v.k})`); G.nEls.forEach(({ g, n }) => g.setAttribute('transform', `translate(${n.x},${n.y})`)); G.eEls.forEach(({ ln, tx, e }) => { const a = G.by[e.a], b = G.by[e.b]; ln.setAttribute('x1', a.x); ln.setAttribute('y1', a.y); ln.setAttribute('x2', b.x); ln.setAttribute('y2', b.y); if (tx) { tx.setAttribute('x', (a.x + b.x) / 2); tx.setAttribute('y', (a.y + b.y) / 2 - 3); } }); }
  function fit() { if (A.view !== '2d') return; const svg = $('#knSvg'); const W = svg.clientWidth, H = svg.clientHeight; if (!W || !G.nodes.length) return; G.moved = false; const xs = G.nodes.map((n) => n.x), ys = G.nodes.map((n) => n.y); const x0 = Math.min(...xs) - 50, x1 = Math.max(...xs) + 50, y0 = Math.min(...ys) - 50, y1 = Math.max(...ys) + 60; const k = Math.min(W / (x1 - x0), H / (y1 - y0), 1.6); G.v = { k, x: W / 2 - k * (x0 + x1) / 2, y: H / 2 - k * (y0 + y1) / 2 }; paint(); }
  const spt = (ev) => { const r = $('#knSvg').getBoundingClientRect(); return { x: ev.clientX - r.left, y: ev.clientY - r.top }; };
  function nodeDown(ev, n) { ev.stopPropagation(); const s = spt(ev); let moved = false; n.fx = n.x; n.fy = n.y; G.drag = n; G.alpha = Math.max(G.alpha, .3); loop();
    const mv = (e) => { const p = spt(e); if (Math.hypot(p.x - s.x, p.y - s.y) > 4) moved = true; n.fx = (p.x - G.v.x) / G.v.k; n.fy = (p.y - G.v.y) / G.v.k; G.alpha = Math.max(G.alpha, .3); G.moved = true; };
    const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); n.fx = null; G.drag = null; if (!moved) nodeSelected(n.id); };
    addEventListener('pointermove', mv); addEventListener('pointerup', up); }
  function nodeSelected(id) { A.sel = id; drawTree(); drawItem(true); if (narrow()) showHc(id, 0, 0, true); if (A.view === '2d') { if (A.focus) drawGraph(true); else glow(); } }
  function glow() { G.nEls.forEach(({ g, n }) => { const c = g.querySelector('circle'); c.setAttribute('stroke', n.id === A.sel ? '#fff' : '#02060f'); c.setAttribute('stroke-width', n.id === A.sel ? 3 : 1.5); }); }
  function wirePanZoom() { const svg = $('#knSvg'); const ptrs = new Map();
    svg.addEventListener('pointerdown', (e) => { ptrs.set(e.pointerId, spt(e)); svg.setPointerCapture(e.pointerId); });
    svg.addEventListener('pointermove', (e) => { if (!ptrs.has(e.pointerId)) return; const prev = ptrs.get(e.pointerId), cur = spt(e); G.moved = true; if (ptrs.size === 1) { G.v.x += cur.x - prev.x; G.v.y += cur.y - prev.y; } else if (ptrs.size === 2) { const o = [...ptrs.entries()].find(([id]) => id !== e.pointerId)[1]; const d0 = Math.hypot(prev.x - o.x, prev.y - o.y), d1 = Math.hypot(cur.x - o.x, cur.y - o.y); if (d0 > 0) zoomAt((cur.x + o.x) / 2, (cur.y + o.y) / 2, d1 / d0); } ptrs.set(e.pointerId, cur); paint(); });
    const end = (e) => ptrs.delete(e.pointerId); svg.addEventListener('pointerup', end); svg.addEventListener('pointercancel', end);
    svg.addEventListener('wheel', (e) => { e.preventDefault(); const p = spt(e); G.moved = true; zoomAt(p.x, p.y, e.deltaY < 0 ? 1.12 : .89); paint(); }, { passive: false });
    function zoomAt(x, y, f) { const v = G.v; const k = Math.max(.2, Math.min(4, v.k * f)); f = k / v.k; v.x = x - (x - v.x) * f; v.y = y - (y - v.y) * f; v.k = k; } }

  /* ------------------------------------------------------------------ 3D graph (own renderer, no libraries) */
  const ui = Object.assign({ speed: 1, dir: 1, fx: true, auto: true }, LS.get('knUi', {}));
  const T = { nodes: [], by: {}, edges: [], rx: -.35, ry: .6, k: 1, alpha: 1, raf: 0, drag: false, v: 0, hover: null,
    stars: Array.from({ length: 240 }, () => { const u = Math.random() * 6.283, v = Math.acos(2 * Math.random() - 1); return { x: Math.sin(v) * Math.cos(u), y: Math.sin(v) * Math.sin(u), z: Math.cos(v), tw: Math.random() * 6.28, s: Math.random() }; }) };
  const saveUi = () => LS.set('knUi', ui);
  function mix(hex, k) { const n = parseInt(hex.slice(1), 16); let r = n >> 16, g = (n >> 8) & 255, b = n & 255; const t = k < 0 ? 0 : 255, a = Math.abs(k); r = Math.round(r + (t - r) * a); g = Math.round(g + (t - g) * a); b = Math.round(b + (t - b) * a); return `rgb(${r},${g},${b})`; }
  function build3d() { const vs = visible(); const items = A.items.filter((x) => !vs || vs.has(x.id)); const old = T.by; T.by = {};
    T.nodes = items.map((x) => { const n = old[x.id] || (() => { const u = Math.random() * 6.283, v = Math.acos(2 * Math.random() - 1), r = 140; return { x: r * Math.sin(v) * Math.cos(u), y: r * Math.sin(v) * Math.sin(u), z: r * Math.cos(v), vx: 0, vy: 0, vz: 0 }; })(); n.id = x.id; T.by[x.id] = n; return n; });
    T.edges = edgesFor(items, T.by); T.alpha = 1; }
  function tick3() { const N = T.nodes, a = T.alpha;
    for (let i = 0; i < N.length; i++) for (let j = i + 1; j < N.length; j++) { let dx = N[j].x - N[i].x, dy = N[j].y - N[i].y, dz = N[j].z - N[i].z; const d2 = dx * dx + dy * dy + dz * dz + .01, d = Math.sqrt(d2), f = 9000 / d2 * a; dx /= d; dy /= d; dz /= d; N[i].vx -= dx * f; N[i].vy -= dy * f; N[i].vz -= dz * f; N[j].vx += dx * f; N[j].vy += dy * f; N[j].vz += dz * f; }
    T.edges.forEach((e) => { const p = T.by[e.a], q = T.by[e.b]; let dx = q.x - p.x, dy = q.y - p.y, dz = q.z - p.z; const d = Math.sqrt(dx * dx + dy * dy + dz * dz) + .01, L = e.t === 'h' ? 80 : 150, f = (d - L) * (e.t === 'h' ? .06 : .015) * a; dx /= d; dy /= d; dz /= d; p.vx += dx * f; p.vy += dy * f; p.vz += dz * f; q.vx -= dx * f; q.vy -= dy * f; q.vz -= dz * f; });
    N.forEach((n) => { n.vx -= n.x * .006 * a; n.vy -= n.y * .006 * a; n.vz -= n.z * .006 * a; n.x += n.vx; n.y += n.vy; n.z += n.vz; n.vx *= .6; n.vy *= .6; n.vz *= .6; }); T.alpha *= .988; }
  function draw3(t) { const c = $('#knCv'); if (!c) return; const W = c.clientWidth, H = c.clientHeight; if (!W || A.view !== '3d' || S.tab !== 'atlas') { T.raf = 0; return; }
    const dpr = devicePixelRatio || 1; if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    const ctx = c.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H); t = t || 0;
    if (T.alpha > .02) tick3();
    const target = (ui.auto && !T.drag && !T.hover) ? .004 * ui.speed * ui.dir : 0; T.v += (target - T.v) * .06; T.ry += T.v;
    let R = 1; T.nodes.forEach((n) => { R = Math.max(R, Math.hypot(n.x, n.y, n.z)); });
    const base = Math.min(W, H) * .42 / R * T.k, F = R * 3; const cy = Math.cos(T.ry), sy = Math.sin(T.ry), cx = Math.cos(T.rx), sx = Math.sin(T.rx);
    const rot = (x, y, z) => { const x1 = x * cy + z * sy, z1 = -x * sy + z * cy; return [x1, y * cx - z1 * sx, y * sx + z1 * cx]; };
    const fx = ui.fx, gl = fx && T.nodes.length <= 150;
    if (fx) { ctx.fillStyle = '#fff'; T.stars.forEach((s) => { const [a, b] = rot(s.x * R * 1.7, s.y * R * 1.7, s.z * R * 1.7); ctx.globalAlpha = .15 + .55 * Math.abs(Math.sin(t / 800 + s.tw)); ctx.fillRect(W / 2 + a * base * .8, H / 2 + b * base * .8, .8 + s.s * 1.3, .8 + s.s * 1.3); });
      ctx.globalAlpha = .14; ctx.strokeStyle = '#8fa6ff'; ctx.lineWidth = 1;
      [[1.3, 0], [1.15, 1]].forEach(([rr, tilt]) => { ctx.beginPath(); for (let i = 0; i <= 72; i++) { const g = i / 72 * 6.283; let X = Math.cos(g) * R * rr, Y = 0, Z = Math.sin(g) * R * rr; if (tilt) { Y = Z * .5; Z = Z * .866; } const [a, b, d] = rot(X, Y, Z), p = F / (F + d); ctx.lineTo(W / 2 + a * base * p, H / 2 + b * base * p); } ctx.stroke(); }); }
    T.nodes.forEach((n) => { const [x1, y2, z2] = rot(n.x, n.y, n.z), p = F / (F + z2); n.p = { x: W / 2 + x1 * base * p, y: H / 2 + y2 * base * p, z: z2, s: p, near: 1 - Math.max(0, Math.min(1, (z2 + R) / (2 * R))) }; });
    ctx.textAlign = 'center';
    T.edges.forEach((e, i) => { const a = T.by[e.a].p, b = T.by[e.b].p, ta = get(e.a), tb = get(e.b); if (!ta || !tb) return; const hot = e.a === A.sel || e.b === A.sel || e.a === T.hover || e.b === T.hover, nr = (a.near + b.near) / 2;
      ctx.globalAlpha = hot ? 1 : .18 + .55 * nr; ctx.lineWidth = (hot ? 2.6 : 1.4) * (a.s + b.s) / 2;
      if (e.t === 'h') { const g = ctx.createLinearGradient(a.x, a.y, b.x, b.y); g.addColorStop(0, colr(ta)); g.addColorStop(1, colr(tb)); ctx.strokeStyle = g; ctx.setLineDash([]); } else { ctx.strokeStyle = '#d6a8ff'; ctx.setLineDash([6, 4]); }
      if (gl) { ctx.shadowBlur = hot ? 14 : 5; ctx.shadowColor = e.t === 'h' ? colr(ta) : '#c58cff'; }
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.setLineDash([]); ctx.shadowBlur = 0;
      if (fx && e.t === 'x') for (let k = 0; k < 2; k++) { const u = (t * .00035 + i * .37 + k * .5) % 1; ctx.globalAlpha = Math.min(1, .9 * (hot ? 1 : nr + .2)); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u, 2 * (a.s + b.s) / 2 + .5, 0, 6.283); ctx.fill(); }
      if (e.t === 'x' && A.lbl && (nr > .65 || hot)) { ctx.font = '10px system-ui'; ctx.globalAlpha = hot ? 1 : nr; ctx.lineWidth = 3; ctx.strokeStyle = '#02060f'; ctx.strokeText(e.l, (a.x + b.x) / 2, (a.y + b.y) / 2 - 3); ctx.fillStyle = '#ecd5ff'; ctx.fillText(e.l, (a.x + b.x) / 2, (a.y + b.y) / 2 - 3); } });
    [...T.nodes].sort((p, q) => q.p.z - p.z).forEach((n) => { const x = get(n.id); if (!x) return; const hov = n.id === T.hover, sel = n.id === A.sel, col = colr(x);
      const r = (x.parent ? 7 : 11) * n.p.s * Math.max(.8, Math.min(1.6, T.k)) * Math.max(.8, base / 1.2) * (hov ? 1.3 : 1); n.p.r = r; ctx.globalAlpha = .45 + .55 * n.p.near;
      if (gl) { ctx.shadowColor = col; ctx.shadowBlur = hov || sel ? 32 : 14; }
      const g = ctx.createRadialGradient(n.p.x - r * .35, n.p.y - r * .35, r * .1, n.p.x, n.p.y, r); g.addColorStop(0, 'rgba(255,255,255,.95)'); g.addColorStop(.3, mix(col, .25)); g.addColorStop(1, mix(col, -.5));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(n.p.x, n.p.y, r, 0, 6.283); ctx.fill(); ctx.shadowBlur = 0;
      if (r > 5) { const pr = x.meta.progress / 100; ctx.lineWidth = Math.max(1.5, r * .18); ctx.strokeStyle = '#ffffff22'; ctx.beginPath(); ctx.arc(n.p.x, n.p.y, r + 3.5, 0, 6.283); ctx.stroke(); if (pr > 0) { ctx.strokeStyle = mix(col, .4); ctx.beginPath(); ctx.arc(n.p.x, n.p.y, r + 3.5, -1.5708, -1.5708 + pr * 6.283); ctx.stroke(); } }
      if (sel || hov) { const pul = sel ? 3 * Math.sin(t / 250) : 0; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.globalAlpha = sel ? .9 : .6; ctx.beginPath(); ctx.arc(n.p.x, n.p.y, r + 8 + pul, 0, 6.283); ctx.stroke(); }
      ctx.globalAlpha = Math.min(1, .5 + n.p.near);
      if (x.meta.pinned) { ctx.fillStyle = '#FFB547'; ctx.font = `${Math.round(r * 1.1 + 4)}px system-ui`; ctx.fillText('★', n.p.x + r + 4, n.p.y - r); }
      if (n.p.near > .5 || sel || hov) { ctx.font = `${Math.round(9 + 3 * n.p.s)}px system-ui`; ctx.globalAlpha = Math.min(1, .3 + n.p.near * 1.2); const lab = x.title.slice(0, 24); ctx.lineWidth = 3; ctx.strokeStyle = '#02060f'; ctx.strokeText(lab, n.p.x, n.p.y + r + 15); ctx.fillStyle = '#E6F4FF'; ctx.fillText(lab, n.p.x, n.p.y + r + 15); } });
    ctx.globalAlpha = 1; T.raf = requestAnimationFrame(draw3); }
  function start3() { cancelAnimationFrame(T.raf); T.raf = requestAnimationFrame(draw3); }
  function wire3() { const c = $('#knCv'); const P = new Map(); let moved = 0;
    const pick = (e) => { const r = c.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top; let best = null, bz = 1e9; T.nodes.forEach((n) => { if (n.p && Math.hypot(n.p.x - px, n.p.y - py) < (n.p.r || 8) + 10 && n.p.z < bz) { best = n; bz = n.p.z; } }); return best; };
    c.addEventListener('pointerdown', (e) => { P.set(e.pointerId, { x: e.clientX, y: e.clientY }); c.setPointerCapture(e.pointerId); if (P.size === 1) moved = 0; T.drag = true; hideHc(); });
    c.addEventListener('pointermove', (e) => { const pr = P.get(e.pointerId);
      if (!pr) { if (e.pointerType === 'mouse') { const b = pick(e); if (b) { showHc(b.id, e.clientX, e.clientY); c.style.cursor = 'pointer'; } else { if (T.hover) hideHc(); c.style.cursor = 'grab'; } } return; }
      const cur = { x: e.clientX, y: e.clientY };
      if (P.size === 1) { const dx = cur.x - pr.x, dy = cur.y - pr.y; moved += Math.abs(dx) + Math.abs(dy); T.ry += dx * .008; T.rx = Math.max(-1.5, Math.min(1.5, T.rx - dy * .008)); }
      else if (P.size === 2) { const o = [...P.entries()].find(([id]) => id !== e.pointerId)[1]; const d0 = Math.hypot(pr.x - o.x, pr.y - o.y), d1 = Math.hypot(cur.x - o.x, cur.y - o.y); if (d0 > 0) T.k = Math.max(.4, Math.min(4, T.k * d1 / d0)); moved += 10; }
      P.set(e.pointerId, cur); });
    const up = (e) => { P.delete(e.pointerId); if (P.size === 0) { T.drag = false; if (moved < 6 && e.type === 'pointerup') { const b = pick(e); if (b) nodeSelected(b.id); } } };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up); c.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') hideHc(); });
    c.addEventListener('wheel', (e) => { e.preventDefault(); T.k = Math.max(.4, Math.min(4, T.k * (e.deltaY < 0 ? 1.1 : .9))); }, { passive: false }); }

  /* ------------------------------------------------------------------ hover / pinned cards */
  function hcHtml(id, pin) { const x = get(id); if (!x) return ''; let th = ''; for (const l of x.links) { const t = thumbOf(l.url); if (t) { th = t; break; } }
    const rel = [...x.rels.map((r) => `<b>${esc(r.label)}</b> → ${esc(get(r.to) ? get(r.to).title : '?')}`), ...Core.incoming(A.items, id).map((r) => `${esc(get(r.from).title)} → <b>${esc(r.label)}</b> this`)];
    return `${th ? `<img src="${esc(th)}" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}<div class="kn-hb"><div style="font-size:12px;color:var(--fg-3);display:flex;gap:6px;align-items:center"><span class="kn-dot" style="background:${colr(x)}"></span>${TYPE_NAME[x.type]} · ${esc(x.meta.status)}${x.meta.pinned ? ' · ★' : ''}${isDue(x) ? ' · 🔁 due' : ''}</div><h4>${esc(x.title)}</h4><small>${esc(Core.pathOf(A.items, id).slice(0, -1).map((a) => a.title).join(' › ') || 'top level')}</small>${x.notes ? `<p>${esc(x.notes)}</p>` : ''}<div class="kn-bar2" style="--tc:${colr(x)}"><i style="width:${x.meta.progress}%"></i></div><div>${x.meta.tags.map((t) => `<span class="kn-tag">#${esc(t)}</span>`).join('')}</div>${rel.length ? `<div class="hr">${rel.slice(0, 4).map((r) => `<div>${r}</div>`).join('')}${rel.length > 4 ? `<div>+${rel.length - 4} more</div>` : ''}</div>` : ''}<small>🔗 ${x.links.length} link(s) · ⇄ ${rel.length} relationship(s)</small>${pin ? '<div class="kn-row" style="margin-top:8px"><button class="b pri" id="knHo" style="flex:1">Open</button><button class="b" id="knHx">✕</button></div>' : ''}</div>`; }
  function showHc(id, x, y, pin) { const it = get(id); if (!it) return; const h = $('#knHc'); if (!h) return;
    if (h.dataset.id !== id || h.dataset.pin !== String(!!pin) || h.style.display !== 'block') { h.innerHTML = hcHtml(id, pin); h.dataset.id = id; h.dataset.pin = String(!!pin); }
    h.style.setProperty('--tc', colr(it)); h.classList.toggle('pin', !!pin); h.style.display = 'block';
    if (pin) { h.style.left = ''; h.style.top = ''; T.hover = id; $('#knHo').onclick = () => { hideHc(); pane('item'); }; $('#knHx').onclick = hideHc; }
    else { const w = 270, hh = h.offsetHeight; let L = x + 18, Tp = y + 18; if (L + w > innerWidth - 8) L = x - w - 18; if (Tp + hh > innerHeight - 8) Tp = innerHeight - hh - 8; h.style.left = Math.max(8, L) + 'px'; h.style.top = Math.max(8, Tp) + 'px'; T.hover = id; } }
  function hideHc() { const h = $('#knHc'); if (!h) return; h.style.display = 'none'; h.dataset.id = ''; T.hover = null; }

  /* ------------------------------------------------------------------ cards */
  function cardFilter(x) { if (!passF(x)) return false; const f = A.cardType; if (f === 'all') return true; if (f === 'pinned') return x.meta.pinned; if (f === 'due') return isDue(x); if (f === 'inbox') { const ib = A.items.find((i) => i.meta.inbox); return !!ib && (x.id === ib.id || x.parent === ib.id); } return x.type === f; }
  function drawCards() { const c = $('#knCards'); if (!c) return; const keep = c.scrollTop; let list = A.cardSort === 'tree' ? Core.flat(A.items) : [...A.items]; list = list.filter(cardFilter);
    if (A.cardSort === 'links') list.sort((a, b) => Core.relationCount(A.items, b.id) - Core.relationCount(A.items, a.id)); else if (A.cardSort === 'progress') list.sort((a, b) => b.meta.progress - a.meta.progress); else if (A.cardSort === 'title') list.sort((a, b) => a.title.localeCompare(b.title)); else if (A.cardSort === 'recent') list.sort((a, b) => dt(b.updated) - dt(a.updated));
    const chip = (v, l) => `<button class="b kn-chp ${A.cardType === v ? 'on' : ''}" data-ct="${v}">${l}</button>`;
    c.innerHTML = `<div class="kn-cbar">${chip('all', 'All (' + A.items.length + ')')}${chip('pinned', '★ Pinned')}${chip('inbox', '📥 Inbox')}${chip('due', '🔁 Due (' + A.items.filter(isDue).length + ')')}${Core.TYPES.map((k) => chip(k, `<span class="kn-dot" style="background:${COL[k]}"></span> ${TYPE_NAME[k]}`)).join('')}<select id="knCs" style="margin-left:auto"><option value="tree">Sort: tree order</option><option value="recent">Recently edited</option><option value="links">Most linked</option><option value="progress">Progress</option><option value="title">Title</option></select></div>
<div class="kn-grid">${list.map((x) => { let th = '', badge = ''; for (const l of x.links) { const t = thumbOf(l.url); if (t) { th = t; const k = Core.linkKind(l.url); if (k.kind !== 'web') badge = k.name; break; } }
      const rel = [...x.rels.map((r) => ({ id: r.to, label: r.label, out: 1 })), ...Core.incoming(A.items, x.id).map((r) => ({ id: r.from, label: r.label }))].filter((r) => get(r.id));
      return `<div class="kn-card ${A.sel === x.id ? 'sel' : ''}" data-id="${esc(x.id)}" style="--tc:${colr(x)}">${th ? `<div class="kn-cth"><img src="${esc(th)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentNode.remove()">${badge ? `<span style="position:absolute;right:6px;bottom:6px;background:#000a;color:#fff;border-radius:10px;padding:0 7px;font-size:11px">${esc(badge)}</span>` : ''}</div>` : ''}<div class="kn-cb"><small>${TYPE_NAME[x.type]} · ${esc(Core.pathOf(A.items, x.id).slice(0, -1).map((a) => a.title).join(' › ') || 'top level')}</small><h4>${esc(x.title)}</h4>${x.notes ? `<p>${esc(x.notes)}</p>` : ''}<div>${x.meta.tags.map((t) => `<span class="kn-tag">#${esc(t)}</span>`).join('')}${x.links.length ? `<span class="kn-tag">🔗 ${x.links.length}</span>` : ''}<span class="kn-tag">${esc(x.meta.status)}</span>${x.meta.pinned ? '<span class="kn-tag" style="color:var(--warn)">★</span>' : ''}${isDue(x) ? '<span class="kn-tag" style="color:var(--warn)">🔁 due</span>' : ''}</div><div class="kn-bar2"><i style="width:${x.meta.progress}%"></i></div><div>${rel.slice(0, 3).map((r) => `<span class="kn-mini" data-go="${esc(r.id)}">${r.out ? '' : '← '}<b>${esc(r.label)}</b>${r.out ? ' →' : ''} ${esc(get(r.id).title.slice(0, 18))}</span>`).join('')}${rel.length > 3 ? `<span class="kn-mini">+${rel.length - 3} more</span>` : ''}</div></div></div>`; }).join('')}<div class="kn-card new" id="knCn">＋ New card</div></div>`;
    $$('[data-ct]', c).forEach((b) => b.onclick = () => { A.cardType = b.dataset.ct; drawCards(); });
    $('#knCs').value = A.cardSort; $('#knCs').onchange = (e) => { A.cardSort = e.target.value; drawCards(); };
    $$('.kn-mini[data-go]', c).forEach((m) => m.onclick = (e) => { e.stopPropagation(); select(m.dataset.go, false); });
    $$('.kn-card[data-id]', c).forEach((d) => d.onclick = () => select(d.dataset.id, true)); $('#knCn').onclick = () => addItem(null); c.scrollTop = keep; }

  /* ------------------------------------------------------------------ search + discovery */
  let webTimer; const closeSearch = () => $('#knSo') && $('#knSo').classList.remove('show');
  const hl = (text, q) => { const s = esc(text); const w = Core.tokens(q).filter(Boolean); if (!w.length) return s; return s.replace(new RegExp('(' + w.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'ig'), '<mark>$1</mark>'); };
  function onQuery() { const q = $('#knQ').value.trim(); A.q = q; if (!q) return closeSearch();
    $('#knSo').classList.add('show'); $('#knSq').innerHTML = '“' + esc(q) + '” ' + semBadge(); const tg = $('#knSemT'); if (tg) tg.onclick = () => { const L = window.LGSemantic; L.setEnabled(!L.enabled()); onQuery(); }; localSearch(q);
    $('#knSe').innerHTML = `<h3>Look elsewhere</h3><div style="display:flex;gap:6px;flex-wrap:wrap;padding:8px 10px 12px">${[['YouTube', 'https://www.youtube.com/results?search_query='], ['Google', 'https://www.google.com/search?q='], ['arXiv', 'https://arxiv.org/search/?searchtype=all&query='], ['Instagram', 'https://www.instagram.com/explore/search/keyword/?q=']].map(([n, u]) => `<a href="${u}${encodeURIComponent(q)}" target="_blank" rel="noopener noreferrer"><button class="b sm">${n} ↗</button></a>`).join('')}</div><div style="padding:0 10px 12px;color:var(--fg-3);font-size:12px">Found a video or post you like? Paste its link into an item's “Links” and it gets a preview.</div>`;
    clearTimeout(webTimer); if (q.length < 3) { $('#knSw').innerHTML = ''; return; }
    $('#knSw').innerHTML = '<h3>Discover — new in this area</h3><div class="kn-empty">Searching the web…</div>'; webTimer = setTimeout(() => webSearch(q), 400); }
  const semDocs = () => A.items.map((x) => ({ id: x.id, text: window.LGSemCore ? window.LGSemCore.itemText(x) : x.title + '. ' + x.notes }));
  const semBadge = () => { const L = window.LGSemantic; if (!L) return ''; const st = L.status(); return `<button class="b sm kn-semb ${st.ready ? 'on' : ''}" id="knSemT" title="Find notes by meaning, not just exact words. Free: a small model runs on this device (about 23 MB, downloaded once).">🧠 ${esc(L.label().replace('Meaning search: ', 'Meaning: '))}</button>`; };
  let semSeq = 0;
  async function meaningSearch(q, lex) { const L = window.LGSemantic; if (!L || !L.enabled()) return; const my = ++semSeq; const r = await L.search(q, semDocs(), { limit: 20, wait: 8000 }); if (my !== semSeq || A.q !== q || r.mode !== 'meaning') return;
    const have = new Set(lex.map((x) => x.id)); const extra = r.results.filter((x) => !have.has(x.id) && x.why !== 'words' && get(x.id)); if (!extra.length) { const h = $('#knSl h3'); if (h) h.innerHTML += ' <small style="color:var(--fg-3)">· meaning ✓</small>'; return; }
    if (!A.best) A.best = extra[0].id;
    const box = document.createElement('div'); box.innerHTML = `<h3>Same meaning, different words (${extra.length})</h3>` + extra.slice(0, 12).map((r2) => { const x = get(r2.id); return `<div class="kn-sr" data-id="${esc(x.id)}"><span class="kn-dot" style="background:${colr(x)}"></span> <b>${esc(x.title)}</b><small>≈ ${r2.score > 0.6 ? 'strong' : r2.score > 0.4 ? 'good' : 'possible'} match by meaning · ${esc(clsName(cls(x)))}</small>${x.notes ? `<small>${esc(x.notes.slice(0, 120))}</small>` : ''}</div>`; }).join('');
    const sl = $('#knSl'); if (!sl) return; const em = sl.querySelector('.kn-empty'); if (em) em.remove(); sl.append(box); $$('.kn-sr', box).forEach((e) => e.onclick = () => { closeSearch(); select(e.dataset.id, true); }); }
  function localSearch(q) { const res = Core.search(A.items, q); A.best = res[0] ? res[0].id : null; meaningSearch(q, res);
    $('#knSl').innerHTML = `<h3>In your Atlas (${res.length})</h3>` + (res.length ? res.slice(0, 20).map((r) => { const x = get(r.id); return `<div class="kn-sr" data-id="${esc(x.id)}"><span class="kn-dot" style="background:${colr(x)}"></span> <b>${hl(x.title, q)}</b><small>${TYPE_NAME[x.type]} · ${esc(Core.pathOf(A.items, x.id).slice(0, -1).map((a) => a.title).join(' / ') || 'top level')} · ${r.titleHit ? 'title' : ''}${r.titleHit && r.noteHit ? ' + ' : ''}${r.noteHit ? 'notes' : ''}${r.videoHit ? (r.titleHit || r.noteHit ? ' + ' : '') + 'video text' : ''} match</small>${r.snippet ? `<small>${hl(r.snippet, q)}</small>` : ''}</div>`; }).join('') : '<div class="kn-empty">Nothing yet — try the discoveries below.</div>');
    const rel = Core.related(A.items, res.map((r) => r.id));
    $('#knSr').innerHTML = rel.length ? '<h3>Related in your Atlas</h3>' + rel.map((r) => `<div class="kn-sr" data-id="${esc(r.id)}"><span class="kn-dot" style="background:${colr(get(r.id))}"></span> <b>${esc(get(r.id).title)}</b><small>${esc(r.why.slice(0, 2).join(' · '))}</small></div>`).join('') : '';
    $$('#knSl .kn-sr,#knSr .kn-sr').forEach((e) => e.onclick = () => { closeSearch(); select(e.dataset.id, true); }); }
  async function webSearch(q) { const my = ++A.webSeq, enc = encodeURIComponent(q);
    const wiki = fetch(`https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${enc}&gsrlimit=5&prop=extracts%7Cpageimages&exintro=1&explaintext=1&exchars=260&piprop=thumbnail&pithumbsize=160&format=json&origin=*`).then((r) => r.json()).then((j) => Object.values((j.query && j.query.pages) || {}).sort((a, b) => a.index - b.index).map((p) => ({ src: 'Wikipedia', group: 'ref', title: p.title, desc: p.extract || '', img: p.thumbnail && p.thumbnail.source, url: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(p.title.replace(/ /g, '_')), type: 'concept' })));
    const hn = fetch(`https://hn.algolia.com/api/v1/search_by_date?query=${enc}&tags=story&hitsPerPage=6`).then((r) => r.json()).then((j) => j.hits.filter((h) => h.title).map((h) => ({ src: 'Hacker News', group: 'new', title: h.title, desc: `${h.points ?? 0} points · ${h.num_comments ?? 0} comments · ${new Date(h.created_at).toLocaleDateString()}`, url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`, type: 'resource' })));
    const [a, b] = await Promise.allSettled([wiki, hn]); if (my !== A.webSeq) return; A.web = [...(a.value || []), ...(b.value || [])].filter((r) => Core.isUrl(r.url)); A.webErr = [a, b].filter((x) => x.status === 'rejected').length; renderWeb(); }
  function parentOpts(sel) { return '<option value="">— top level —</option>' + Core.flat(A.items).map((o) => `<option value="${esc(o.id)}" ${o.id === sel ? 'selected' : ''}>${esc(Core.pathOf(A.items, o.id).map((a) => a.title).join(' › '))}</option>`).join(''); }
  function renderWeb() { const have = new Set(A.items.flatMap((x) => x.links.map((l) => l.url)));
    const row = (r, i) => `<div class="kn-wr">${r.img ? `<img src="${esc(r.img)}" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}<div class="wb"><span class="kn-src">${esc(r.src)}</span><a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">${esc(r.title)}</a><small>${esc((r.desc || '').slice(0, 200))}</small>${have.has(r.url) ? '<small style="color:var(--good)">✓ already in your Atlas</small>' : `<button class="b sm pri" data-add="${i}" style="margin-top:6px">＋ Add to Atlas</button><div class="kn-add" id="knAd${i}"><select data-at="${i}">${Core.TYPES.map((k) => `<option value="${k}" ${k === r.type ? 'selected' : ''}>${TYPE_NAME[k]}</option>`).join('')}</select><select data-ap="${i}">${parentOpts(A.best)}</select><button class="b sm pri" data-ok="${i}">Add here</button></div>`}</div></div>`;
    const grp = (g, t) => { const rs = A.web.map((r, i) => [r, i]).filter(([r]) => r.group === g); return rs.length ? `<h3>${t}</h3>` + rs.map(([r, i]) => row(r, i)).join('') : ''; };
    const w = $('#knSw'); w.innerHTML = (grp('new', 'Discover — newest articles & discussions (Hacker News, latest first)') + grp('ref', 'Discover — reference (Wikipedia)')) || `<h3>Discover</h3><div class="kn-empty">${A.webErr ? 'Web search unavailable right now.' : 'No web results.'}</div>`;
    $$('[data-add]', w).forEach((b) => b.onclick = () => $('#knAd' + b.dataset.add).classList.toggle('show'));
    $$('[data-ok]', w).forEach((b) => b.onclick = () => { const i = +b.dataset.ok; const r = A.web[i]; const parent = $(`[data-ap="${i}"]`, w).value || null;
      const it = create({ title: r.title, type: $(`[data-at="${i}"]`, w).value, parent, order: kids(parent).length, notes: (r.desc ? r.desc + '\n\n' : '') + 'Source: ' + r.src, links: [{ label: r.title, url: r.url }], meta: { status: 'idea', tags: ['discovered'] }, rels: A.best && A.best !== parent ? [{ to: A.best, label: 'discovered via search' }] : [] });
      if (parent) { A.collapsed[parent] = false; LS.set('knCollapsed', A.collapsed); }
      b.closest('.wb').querySelector('[data-add]').remove(); b.closest('.kn-add').outerHTML = `<small style="color:var(--good)">✓ Added under “${esc(parent && get(parent) ? get(parent).title : 'top level')}” — <a href="#" data-open="${esc(it.id)}">open</a></small>`;
      const o = $(`[data-open="${it.id}"]`, w); if (o) o.onclick = (e) => { e.preventDefault(); closeSearch(); select(it.id, true); }; drawAll(); toast('Added to Atlas'); }); }

  /* ------------------------------------------------------------------ capture, export, Notion */
  function inbox() { let x = A.items.find((i) => i.meta.inbox); if (!x) x = create({ id: 'k-inbox', title: 'Inbox', type: 'note', notes: 'Quick-captured items land here. Triage them into the tree.', order: kids(null).length, meta: { status: 'active', tags: ['inbox'], inbox: true } }, { silent: true }); return x; }
  function capture(text) { text = text.trim(); if (!text) return; if (window.LGReelsUI && window.LGReelsUI.interceptCapture && window.LGReelsUI.interceptCapture(text)) return; const ib = inbox(); const us = Core.urlsIn(text); const only = us.length === 1 && text === us[0];
    const it = create({ title: only ? Core.linkKind(text).name + ' capture' : text.split('\n')[0].slice(0, 70), type: only ? 'resource' : 'note', parent: ib.id, order: kids(ib.id).length, notes: only ? '' : text, links: only ? [{ label: '', url: text }] : [], meta: { status: 'idea', tags: ['captured'] } });
    A.collapsed[ib.id] = false; if (only) pvFetch(text).then(() => { const t = PV[text] && PV[text].title; const cur = get(it.id); if (t && cur && cur.title.endsWith(' capture')) { edit(it.id, { title: t.slice(0, 300) }); drawAll(); } });
    drawAll(); toast('Captured to Inbox'); }
  function download(name, mime, text) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: mime })); a.download = name; document.body.append(a); a.click(); setTimeout(() => { a.remove(); URL.revokeObjectURL(a.href); }, 500); }
  const stamp = () => new Date().toISOString().slice(0, 10);
  function menu() { K.openModal(`<h3>Atlas — export, backup, Notion</h3><div class="kn" style="gap:8px">
   <button class="b" id="knJ">⬇ Full JSON backup (everything in Atlas)</button><button class="b" id="knC">⬇ CSV — Notion-ready (IDs, parents, relations)</button><button class="b" id="knM">⬇ Markdown outline</button>
   <div style="display:flex;gap:6px"><button class="b" id="knI" style="flex:1">⬆ Import a JSON backup…</button><input type="file" id="knIf" accept=".json,application/json" style="display:none"></div>
   <hr style="border:0;border-top:1px solid var(--line);width:100%"><b>Notion mirror</b><div style="font-size:12px;color:var(--fg-3)">One-way: Galaxy → Notion, into the “Galaxy” section of your Book: Books (category → chapter), an A–Z Index, an Export guide and the full “All items” table. It updates by itself every 15 minutes and shortly after you edit. Notion is never an editing source and nothing else in your Book is changed.</div>
   <div id="knNo" style="font-size:12.5px;color:var(--fg-2)">${nbText()}</div><div style="display:flex;gap:6px;flex-wrap:wrap"><button class="b pri" id="knNs">Mirror now</button><a href="https://github.com/${esc((window.LG && window.LG.GH && window.LG.GH.repo()) || 'ArpithPaliwal/Learning-Galaxy')}/actions/workflows/notion-mirror.yml" target="_blank" rel="noopener noreferrer"><button class="b">Runs on GitHub ↗</button></a></div>
   <hr style="border:0;border-top:1px solid var(--line);width:100%"><b>Meaning search</b><div style="font-size:12px;color:var(--fg-3)">Find notes by what you mean, not exact words — in Atlas, full screen, Ctrl+K and Jarvis. Free and private: a small model (about 23 MB, downloaded once) runs on this device. Off = words only.</div><label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="knSemC" ${window.LGSemantic && window.LGSemantic.enabled() ? 'checked' : ''} style="width:auto;min-height:0"> <span id="knSemL">${esc(window.LGSemantic ? window.LGSemantic.label() : 'not available')}</span></label>
   <hr style="border:0;border-top:1px solid var(--line);width:100%"><b>Research</b><div style="font-size:12px;color:var(--fg-3)">Claude Code searches the web + YouTube for resources for items that have few (a batch of up to 12 per run; weekly on Mondays too).</div><button class="b" id="knRa">🔎 Research all (Claude Code)</button><div style="font-size:12px;color:var(--fg-3);margin-top:6px">Saves each YouTube video's description and captions with its item, so searching the Atlas (and Jarvis) finds what is said in the video. Runs on GitHub after every research, and daily.</div><button class="b" id="knVt">🎬 Fetch video descriptions &amp; transcripts</button>
   <hr style="border:0;border-top:1px solid var(--line);width:100%"><button class="b" id="knBr">🧠 Start from my Brain (links, never edits, your topics)</button><button class="b" id="knCr">🎓 Add my Courses to the Atlas (adds items only; your courses are not changed)</button>
   <div style="display:flex;justify-content:flex-end"><button class="b" id="knMx">Close</button></div></div>`, () => {
    $('#knJ').onclick = () => download(`learning-galaxy-atlas-${stamp()}.json`, 'application/json', Core.toBackup(A.items.map((i) => ({ ...dataOf(i), id: i.id, updated: i.updated }))));
    $('#knC').onclick = () => download(`learning-galaxy-atlas-${stamp()}.csv`, 'text/csv;charset=utf-8', Core.toCSV(A.items)); $('#knM').onclick = () => download(`learning-galaxy-atlas-${stamp()}.md`, 'text/markdown;charset=utf-8', Core.toMarkdown(A.items));
    $('#knI').onclick = () => $('#knIf').click();
    $('#knIf').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; const { items, errors } = Core.parseBackup(await f.text()); if (errors.length && !items.length) return toast('Not a valid backup: ' + errors[0]);
      const plan = Core.mergeImport(A.items, items); const msg = `Import ${plan.create.length} new, update ${plan.update.length} (their older local versions are kept as "(previous)" copies), skip ${plan.skipped.length}${errors.length ? `, ${errors.length} unreadable` : ''}. Nothing is deleted.`;
      if (!confirm(msg)) return; plan.create.forEach((i) => { put(COLLECTION, i.id, dataOf(i)); }); plan.keep.forEach((i) => put(COLLECTION, i.id, dataOf(i))); plan.update.forEach((i) => put(COLLECTION, i.id, dataOf(i))); K.closeModal(); toast('Imported'); };
    { const c = $('#knSemC'); if (c) c.onchange = () => { window.LGSemantic.setEnabled(c.checked); const off = window.LGSemantic.onChange(() => { const l = $('#knSemL'); if (l) l.textContent = window.LGSemantic.label(); else off(); }); }; }
    $('#knRa').onclick = async () => { try { const ok = await window.LG.GH.runWorkflow('atlas-research.yml', { scope: 'all' }); toast(ok ? 'Claude Code research started for the whole Atlas.' : 'Opened GitHub Actions: press Run workflow.'); } catch (e) { toast('Could not start: ' + e.message); } }; $('#knNs').onclick = () => mirrorNow($('#knNo')); $('#knBr').onclick = () => { K.closeModal(); startFromBrain(); }; $('#knCr').onclick = () => { K.closeModal(); startFromCourses(); }; $('#knVt').onclick = async () => { try { const ok = await window.LG.GH.runWorkflow('video-text.yml', {}); toast(ok ? 'Fetching video descriptions and transcripts on GitHub. They appear in a few minutes.' : 'Opened the Actions page: press Run workflow.'); } catch (e) { toast('Could not start it: ' + (e.message || e)); } }; $('#knMx').onclick = () => K.closeModal(); }); }
  /* ----- Notion mirror status + triggers (the mirror itself runs in GitHub Actions; the app only shows status and can ask for a run) ----- */
  const ago = (iso) => { const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000)); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' d ago'; };
  const nstat = () => C('meta').get('notionSync');
  function nbText() { const st = nstat(); if (!st) return 'No mirror run recorded yet. The first one happens within 15 minutes (or press Mirror now).'; if (!st.ok) return `Last run failed ${ago(st.at)}: ${esc(st.error || 'unknown error')}`; const c = st.counts || {}; return `Last run ${ago(st.at)}: ${st.items} item(s) · ${c.create || 0} created · ${c.update || 0} updated · ${c.archive || 0} archived${st.url ? ` · <a href="${esc(st.url)}" target="_blank" rel="noopener noreferrer">open in Notion ↗</a>` : ''}`; }
  function nbBadge() { const b = $('#knNb'); if (!b) return; const st = nstat(); const lastEdit = A.items.reduce((m, i) => Math.max(m, dt(i.updated)), 0);
    b.textContent = !st ? 'Notion · waiting' : !st.ok ? 'Notion ⚠ failed' : lastEdit > Date.parse(st.at) + 1000 ? 'Notion · syncing…' : 'Notion ✓ ' + ago(st.at); b.style.color = st && !st.ok ? 'var(--crit)' : ''; }
  async function mirrorNow(out) { out.textContent = 'Asking GitHub to run the mirror…'; try { const ok = await window.LG.GH.runWorkflow('notion-mirror.yml', { mode: 'sync' }); out.innerHTML = ok ? 'Started. It takes about a minute; the status above and the badge update by themselves.' : 'Add a GitHub token in ⚡ App → Builder to start it from here. (It still runs by itself every 15 minutes.)'; } catch (e) { out.textContent = 'Could not start it: ' + e.message; } }
  let mirrorTimer;
  function autoMirror() { // shortly after edits settle, ask for a run once per distinct edit (the 15-minute schedule is the safety net)
    const lastEdit = A.items.reduce((m, i) => Math.max(m, dt(i.updated)), 0); const st = nstat(); if (!lastEdit || (st && lastEdit <= Date.parse(st.at) + 1000)) return;
    if (LS.get('knDispatched', 0) >= lastEdit || !(window.LG && window.LG.GH && window.LG.GH.hasToken())) return;
    clearTimeout(mirrorTimer); mirrorTimer = setTimeout(async () => { try { LS.set('knDispatched', lastEdit); await window.LG.GH.runWorkflow('notion-mirror.yml', { mode: 'sync' }); } catch (e) { /* the schedule will catch up */ } }, 45000); }

  /* ----- review mode, insights, start from Brain ----- */
  function reviewModal() { const due = A.items.filter(isDue).sort((a, b) => (a.meta.reviewed || 0) - (b.meta.reviewed || 0)); let i = 0;
    const draw = () => { const x = due[i]; if (!x) { $('#knRvB').innerHTML = `<div class="kn-empty">🎉 Nothing left to review.</div><div style="text-align:center"><button class="b" id="knRvX">Close</button></div>`; $('#knRvX').onclick = () => K.closeModal(); return; }
      $('#knRvB').innerHTML = `<div style="font-size:12px;color:var(--fg-3)">${i + 1} of ${due.length} · ${esc(Core.pathOf(A.items, x.id).slice(0, -1).map((a) => a.title).join(' › ') || 'top level')}</div><h3 style="margin:4px 0">${esc(x.title)}</h3><div style="max-height:34vh;overflow:auto;white-space:pre-wrap;color:var(--fg-2)">${esc(x.notes) || '<span style="color:var(--fg-3)">(no notes yet)</span>'}</div>${x.links[0] ? pvCard(x.links[0].url, x.links[0].label, true) : ''}<div style="display:flex;gap:6px;margin-top:10px;flex-wrap:wrap"><button class="b pri" id="knRvOk">✓ Reviewed</button><button class="b" id="knRvSn">Snooze 3 days</button><button class="b" id="knRvOp">Open</button><button class="b" id="knRvSk">Skip</button></div>`;
      $('#knRvOk').onclick = () => { edit(x.id, { meta: { ...get(x.id).meta, reviewed: Date.now() } }); i++; draw(); }; $('#knRvSn').onclick = () => { edit(x.id, { meta: { ...get(x.id).meta, reviewed: Date.now() - (Core.REVIEW_DAYS - 3) * 864e5 } }); i++; draw(); };
      $('#knRvSk').onclick = () => { i++; draw(); }; $('#knRvOp').onclick = () => { K.closeModal(); select(x.id, true); }; };
    K.openModal(`<h3>🔁 Review (${due.length} due)</h3><div id="knRvB" class="kn"></div>`, draw); }
  function insightsModal() { const r = Core.insights(A.items); const row = (id, extra) => `<div class="kn-sr" data-oid="${esc(id)}"><span class="kn-dot" style="background:${colr(get(id))}"></span> ${esc(get(id).title)}${extra ? `<small>${esc(extra)}</small>` : ''}</div>`;
    const sg = A.items.flatMap((x) => Core.suggestLinks(A.items, x.id, { limit: 2 }).map((g) => ({ from: x.id, ...g }))).slice(0, 6);
    K.openModal(`<h3>📊 Insights</h3><div class="kn" style="gap:10px"><div style="color:var(--fg-2)">${r.total} items · ${r.links} cross-links · ${r.due.length} due for review · ${r.inbox} in the Inbox</div>
      ${r.hubs.length ? `<div><b>Hubs</b> (most connected)${r.hubs.map((h) => row(h.id, h.n + ' connections')).join('')}</div>` : ''}
      ${r.orphans.length ? `<div><b>Orphans</b> — not linked to anything, no children${r.orphans.slice(0, 8).map((id) => row(id)).join('')}${r.orphans.length > 8 ? `<small>+${r.orphans.length - 8} more</small>` : ''}</div>` : '<div>✓ No orphans.</div>'}
      ${sg.length ? `<div><b>Possible links</b>${sg.map((g) => `<div class="kn-sr" data-oid="${esc(g.from)}">${esc(get(g.from).title)} ↔ ${esc(get(g.id).title)}<small>${esc(g.why)}</small></div>`).join('')}</div>` : ''}
      <div style="display:flex;justify-content:flex-end"><button class="b" id="knIx">Close</button></div></div>`, () => { $$('[data-oid]', $('#mcard')).forEach((e) => e.onclick = () => { K.closeModal(); select(e.dataset.oid, true); }); $('#knIx').onclick = () => K.closeModal(); }); }
  function startFromBrain() { const topics = {}, cats = {}; for (const [id, t] of C('topics')) topics[id] = t; for (const [id, c] of C('categories')) cats[id] = c;
    const plan = Core.fromTopics(topics, cats, A.items); const na = plan.filter((i) => i.type === 'area').length, nt = plan.length - na;
    if (!plan.length) return toast(Object.keys(topics).length ? 'Everything from your Brain is already in the Atlas' : 'No topics in your Brain yet');
    if (!confirm(`Add ${nt} topic item(s) in ${na} area(s) to the Atlas?\n\nEach item only POINTS at its Brain topic (status shown read-only). Your topics, notes and progress are not changed, and Undo removes the new items.`)) return;
    const ids = []; plan.forEach((it) => { put(COLLECTION, it.id, dataOf(it)); A.items.push(it); A.map.set(it.id, it); ids.push(it.id); }); record({ kind: 'creates', ids, at: Date.now() }); drawAll(); toast(`Added ${plan.length} items from your Brain`); }

  function startFromCourses() { const courses = {}; for (const [id, c] of C('courses')) courses[id] = c;
    const plan = window.LGReels.fromCourses(courses, A.items); if (!plan.create.length && !plan.patch.length) return toast(Object.keys(courses).length ? 'Your courses are already in the Atlas' : 'No courses yet');
    const nm = plan.create.filter((i) => i.type !== 'area').length, na = plan.create.length - nm;
    if (!confirm(`Add ${na} course area(s) and ${nm} module lesson(s) to the Atlas${plan.patch.length ? ` and append new videos to ${plan.patch.length} existing lesson(s)` : ''}?\n\nEach module becomes a lesson in order (prerequisite chain), with its videos as previewable links. Your courses are not changed, nothing is removed, and Undo removes the new items.`)) return;
    const ids = []; plan.create.forEach((it) => { put(COLLECTION, it.id, dataOf(it)); A.items.push(it); A.map.set(it.id, it); ids.push(it.id); });
    plan.patch.forEach((p) => edit(p.id, { links: p.links })); record({ kind: 'creates', ids, at: Date.now() }); drawAll(); toast(`Added ${plan.create.length} item(s) from your courses`); }

  /* ----- full-screen map: dotted canvas, a small card per item, every connection drawn ----- */
  const FW = 168, FH = 64; let FS = null;
  /** Tiles: the dotted canvas with one small card per item and every connection drawn. opts.embed → inside the Atlas view (Tiles mode),
   *  otherwise full screen. opts.about → show only what is about that (words + meaning) plus its direct connections. opts.category → {cat, sub}. */
  function openFull(opts = {}) {
    if (opts.category || (opts.about && !opts.keepFilter)) { A.filter = { cat: (opts.category && opts.category.cat) || '', sub: (opts.category && opts.category.sub) || '' }; LS.set('knFilter', A.filter); drawCats(); } // “everything about X” means everything, not X inside an old filter
    if (FS) { if (opts.embed === false && FS.embed) setFullMode(false); else if (opts.embed === true && !FS.embed) setFullMode(true); if (opts.about !== undefined) setAbout(opts.about); else if (opts.category) { layoutFull(false); drawFull(); fitFull(); } return; }
    if (!A.items.length) return toast('Nothing to show yet — add an item first.');
    const ov = document.createElement('div'); ov.className = 'kn-full' + (opts.embed ? ' embed' : ''); ov.id = 'knFull';
    ov.innerHTML = `<div class="kn-fbar"><b class="kn-ftitle">⌬ Atlas</b><input id="knFq" type="search" placeholder="Find a card…" autocomplete="off" aria-label="Find a card"><select id="knFcat" title="Show category" aria-label="Category"></select><span class="kn-fsp"></span><button class="kn-fi" id="knFjar" title="Jarvis" aria-label="Jarvis">✦<span>Jarvis</span></button><button class="kn-fi" id="knFmore" title="Map options" aria-label="Map options" aria-expanded="false">⚙<span>Options</span></button><button class="kn-fi" id="knFexp" title="Full screen" aria-label="Full screen">⛶</button><button class="kn-fi kn-fx" id="knFx2" title="Close" aria-label="Close">✕</button></div><div class="kn-fopt" id="knFopt" hidden><label>Colour<select id="knFcb" title="Colour coding">${$('#knCb').innerHTML}</select></label><label>Spacing<select id="knFsp" title="Spacing between cards"><option value="0.85">Snug</option><option value="1">Normal</option><option value="1.35">Airy</option><option value="1.8">Very airy</option></select></label><button class="b sm" id="knFgrp" title="Separate the map into one area per main category">▦ Group: on</button><button class="b sm" id="knFlb">Labels: on</button><button class="b sm" id="knFfit">Fit</button><button class="b sm" id="knFrl" title="Forget my card positions and re-arrange">Re-arrange</button><span id="knFinfo" style="color:var(--fg-3);font-size:12px"></span></div><span class="kn-fab" id="knFab" hidden></span>
      <div class="kn-fview" id="knFv"><div class="kn-fworld" id="knFw"><svg id="knFsvg" width="1" height="1"></svg><div id="knFcards"></div></div></div><div class="kn-leg2" id="knFl"></div>
      <div class="kn-fpanel" id="knFp" hidden></div><section class="kn-fjar" id="knFjarbox" hidden></section>`;
    (opts.embed ? $('#knStage .kn-view') : document.body).append(ov); FS = { ov, embed: !!opts.embed, about: null, v: { x: 0, y: 0, k: 1 }, pos: {}, sel: A.sel, lbl: true, q: '', group: LS.get('knFullGroup', true), spread: LS.get('knFullSpread', 1.35), regions: [], jarHidden: LS.get('knTilesJarHidden', window.innerWidth < 700), jarSize: LS.get('knTilesJarSize', 'small'), jarBusy: false, jarMsgs: [] }; FS.saved = LS.get(posKey(), {});
    $('#knFcb', ov).value = A.colorBy; layoutFull(false); drawFull(); fitFull();
    if (!opts.embed) { try { ov.requestFullscreen && ov.requestFullscreen().catch(() => {}); } catch (e) { /* the overlay itself already fills the window */ } }
    const close = () => { if (!FS) return; if (!FS.embed && A.view === 'tiles' && S.tab === 'atlas') { setFullMode(true); return; } /* full screen → back to the Tiles view */ document.removeEventListener('keydown', onKey, true); document.removeEventListener('fullscreenchange', onFs); try { document.fullscreenElement && document.exitFullscreen(); } catch (e) { /* ignore */ } ov.remove(); FS = null; drawAll(); };
    const onKey = (e) => { if (FS && FS.embed) return; if (e.key === 'Escape' && !/INPUT/.test((document.activeElement || {}).tagName || '')) { e.stopPropagation(); close(); } };
    const onFs = () => { if (!document.fullscreenElement && FS && !FS.embed) close(); };
    document.addEventListener('keydown', onKey, true); document.addEventListener('fullscreenchange', onFs); FS.close = close;
    $('#knFx2', ov).onclick = close; $('#knFexp', ov).onclick = () => setFullMode(!FS.embed); $('#knFjar', ov).onclick = () => setJarHidden(!FS.jarHidden); const mo = $('#knFmore', ov), tray = $('#knFopt', ov); mo.onclick = () => { tray.hidden = !tray.hidden; requestAnimationFrame(fbh); mo.classList.toggle('on', !tray.hidden); mo.setAttribute('aria-expanded', String(!tray.hidden)); }; const fbh = () => ov.style.setProperty('--fbh', ($('.kn-fbar', ov).offsetHeight + (tray.hidden ? 0 : tray.offsetHeight) + ($('#knFab', ov).hidden ? 0 : $('#knFab', ov).offsetHeight + 6)) + 'px'); if (window.ResizeObserver) { const ro = new ResizeObserver(fbh); ro.observe($('.kn-fbar', ov)); ro.observe(tray); ro.observe($('#knFab', ov)); } fbh(); syncFullMode(); syncJar();
    if (opts.about) setAbout(opts.about); $('#knFfit', ov).onclick = fitFull; $('#knFlb', ov).onclick = (e) => { FS.lbl = !FS.lbl; e.target.textContent = 'Labels: ' + (FS.lbl ? 'on' : 'off'); drawFull(); };
    $('#knFrl', ov).onclick = () => { FS.saved = {}; LS.set(posKey(), {}); layoutFull(true); drawFull(); fitFull(); };
    const fc = $('#knFcat', ov); fc.innerHTML = `<option value="">All categories</option>` + A.tax.cats.map((c) => `<option value="${esc(c.id)}|">${esc(c.name)}</option>${c.subs.map((y) => `<option value="${esc(c.id)}|${esc(y.id)}">— ${esc(c.name)} › ${esc(y.name)}</option>`).join('')}`).join('');
    fc.value = A.filter.cat ? A.filter.cat + '|' + (A.filter.sub || '') : ''; fc.onchange = () => { const [c, sb] = (fc.value || '|').split('|'); setFilter(c, sb); };
    const gb = $('#knFgrp', ov); const syncG = () => { gb.textContent = '▦ Group: ' + (FS.group ? 'on' : 'off'); }; syncG(); gb.onclick = () => { FS.group = !FS.group; LS.set('knFullGroup', FS.group); syncG(); FS.saved = LS.get(posKey(), {}); layoutFull(false); drawFull(); fitFull(); };
    const sp = $('#knFsp', ov); sp.value = String(FS.spread); sp.onchange = () => { FS.spread = +sp.value; LS.set('knFullSpread', FS.spread); FS.saved = LS.get(posKey(), {}); layoutFull(false); drawFull(); fitFull(); };
    $('#knFcb', ov).onchange = (e) => { A.colorBy = e.target.value; LS.set('knColorBy', A.colorBy); $('#knCb').value = A.colorBy; drawFull(); };
    let fqT = 0; $('#knFq', ov).oninput = (e) => { FS.q = e.target.value.trim().toLowerCase(); FS.semHits = null; paintFull(); clearTimeout(fqT); const q = FS.q; if (q.length > 2 && window.LGSemantic && window.LGSemantic.enabled()) fqT = setTimeout(async () => { const r = await window.LGSemantic.search(q, semDocs(), { limit: 25, wait: 8000 }); if (!FS || FS.q !== q || r.mode !== 'meaning') return; FS.semHits = new Set(r.results.map((x) => x.id)); paintFull(); }, 300); };
    $('#knFq', ov).onkeydown = (e) => { if (e.key === 'Enter' && FS.q) { const m = A.items.find((x) => (x.title + ' ' + x.notes).toLowerCase().includes(FS.q)) || (FS.semHits && get([...FS.semHits][0])); if (m) { FS.sel = m.id; centerOn(m.id); paintFull(); showFp(); } } else if (e.key === 'Escape') { e.target.value = ''; FS.q = ''; e.target.blur(); paintFull(); } };
    panZoomFull();
  }
  function syncFullMode() { const b = $('#knFexp', FS.ov); b.textContent = FS.embed ? '⛶' : '⤡'; b.title = b.ariaLabel = FS.embed ? 'Full screen' : 'Show inside Atlas'; $('#knFx2', FS.ov).hidden = FS.embed; }
  function setFullMode(embed) { if (!FS) return; FS.embed = embed; FS.ov.classList.toggle('embed', embed);
    if (embed) { try { document.fullscreenElement && document.exitFullscreen(); } catch (e) { /* ignore */ } if (A.view !== 'tiles') { A.view = 'tiles'; LS.set('knView', 'tiles'); const st = $('#knStage'); ['2d', '3d', 'cards', 'tiles'].forEach((v) => st.classList.toggle('v-' + v, v === 'tiles')); $$('#knSeg button').forEach((x) => x.classList.toggle('on', x.dataset.v === 'tiles')); cancelAnimationFrame(T.raf); } if (narrow()) pane('explore'); const host = $('#knStage .kn-view'); if (host) host.append(FS.ov); }
    else { document.body.append(FS.ov); try { FS.ov.requestFullscreen && FS.ov.requestFullscreen().catch(() => {}); } catch (e) { /* fills the window anyway */ } }
    syncFullMode(); setTimeout(fitFull, 60); }
  /** Focus the tiles on a subject: word matches + meaning matches, plus their parents, children and linked items. */
  async function setAbout(q) { q = String(q || '').trim(); if (!FS) return; if (!q) { FS.about = null; aboutChip(); layoutFull(false); drawFull(); fitFull(); return []; }
    const core = new Set(Core.search(A.items, q).map((r) => r.id)); if (window.LGSemCore) window.LGSemCore.rank(q, semDocs(), { limit: 30 }).forEach((r) => core.add(r.id)); FS.about = { q, core, ids: grow(core) }; aboutChip(); layoutFull(false); drawFull(); fitFull();
    if (window.LGSemantic && window.LGSemantic.enabled()) { const r = await window.LGSemantic.search(q, semDocs(), { limit: 30, wait: 9000 }); if (FS && FS.about && FS.about.q === q) { r.results.filter((x) => x.why !== 'words' ? x.sem >= 0.3 || x.score >= 0.3 : true).forEach((x) => core.add(x.id)); FS.about = { q, core, ids: grow(core) }; aboutChip(); layoutFull(false); drawFull(); fitFull(); } }
    return [...core]; }
  function grow(core) { const ids = new Set(core); for (const id of core) { const x = get(id); if (!x) continue; if (x.parent) ids.add(x.parent); x.rels.forEach((r) => ids.add(r.to)); Core.incoming(A.items, id).forEach((r) => ids.add(r.from)); kids(id).forEach((k) => ids.add(k.id)); } return ids; }
  function aboutChip() { const c = $('#knFab', FS.ov); if (!FS.about) { c.hidden = true; return; } c.hidden = false; c.innerHTML = `About “${esc(FS.about.q)}” · ${FS.about.core.size} + ${FS.about.ids.size - FS.about.core.size} connected <button class="b sm" title="Show everything">✕</button>`; c.querySelector('button').onclick = () => setAbout(''); }
  function setJarHidden(hide) { if (!FS) return; FS.jarHidden = !!hide; LS.set('knTilesJarHidden', FS.jarHidden); syncJar(); }
  function syncJar() { if (!FS) return; const j = $('#knFjarbox', FS.ov), b = $('#knFjar', FS.ov); j.hidden = FS.jarHidden; FS.ov.classList.toggle('jar-open', !FS.jarHidden); b.classList.toggle('on', !FS.jarHidden); b.title = FS.jarHidden ? 'Show Jarvis' : 'Hide Jarvis'; if (!FS.jarHidden) drawJar(); }
  function drawJar() { if (!FS) return; const j = $('#knFjarbox', FS.ov); if (!j) return; j.classList.toggle('big', FS.jarSize === 'big');
    j.innerHTML = `<div class="kn-fjh"><b>✦ Jarvis</b><span class="kn-fjcontext">${FS.sel && get(FS.sel) ? esc(get(FS.sel).title) : 'Atlas assistant'}</span><button class="b sm" id="knFjSize">${FS.jarSize === 'big' ? '↙ Small' : '↗ Large'}</button><button class="b sm" id="knFjMic" title="Talk to Jarvis">🎙</button><button class="b sm" id="knFjHide">✕ Hide</button></div>
      <div class="kn-fjlog" id="knFjlog">${FS.jarMsgs.length ? FS.jarMsgs.slice(-10).map((m) => `<div class="kn-fjm ${m.who}">${esc(m.text).replace(/\n/g,'<br>')}</div>`).join('') : '<div class="kn-fjempty">Ask about this tile, find related notes/resources, or tell Jarvis to change something in Galaxy.</div>'}${FS.jarBusy ? '<div class="kn-fjm bot">…</div>' : ''}</div>
      <form class="kn-fjform" id="knFjform"><input id="knFjin" autocomplete="off" placeholder="Ask Jarvis about ${esc(FS.sel && get(FS.sel) ? get(FS.sel).title : 'the Atlas')}…"><button class="b pri" ${FS.jarBusy ? 'disabled' : ''}>Send</button></form>`;
    $('#knFjSize', j).onclick = () => { FS.jarSize = FS.jarSize === 'big' ? 'small' : 'big'; LS.set('knTilesJarSize', FS.jarSize); drawJar(); };
    $('#knFjHide', j).onclick = () => setJarHidden(true); $('#knFjMic', j).onclick = () => { const m = document.querySelector('#jMic'); if (m) m.click(); else toast('Jarvis voice is not available on this screen.'); };
    $('#knFjform', j).onsubmit = async (e) => { e.preventDefault(); const input = $('#knFjin', j), text = input.value.trim(); if (!text || FS.jarBusy) return;
      const item = FS.sel && get(FS.sel); const context = item ? `Selected Atlas tile: “${item.title}” (id ${item.id}, category ${clsName(cls(item))}). Notes: ${item.notes || 'none'}. Resources: ${item.links.map((l) => `${l.label || l.url} ${l.url}`).join('; ') || 'none'}.` : 'Atlas Tiles map is open.';
      FS.jarMsgs.push({ who: 'user', text }); FS.jarBusy = true; drawJar();
      try { const r = await (window.LGJarvis && window.LGJarvis.ask ? window.LGJarvis.ask(`${context}\n\n${text}`, { label: text, tile: true }) : Promise.reject(new Error('Jarvis is not ready')));
        if (!FS) return; FS.jarMsgs.push({ who: 'bot', text: (r && r.text) || 'I could not get a reply.' });
      } catch (err) { if (FS) FS.jarMsgs.push({ who: 'bot', text: String(err.message || err) }); }
      if (FS) { FS.jarBusy = false; drawJar(); const log = $('#knFjlog', FS.ov); if (log) log.scrollTop = log.scrollHeight; }
    };
    const log = $('#knFjlog', j); if (log) log.scrollTop = log.scrollHeight;
  }

  const posKey = () => 'knFullPos.' + (FS && FS.group ? 'g' : 'f') + '.' + (FS ? FS.spread : 1); // your dragged positions are kept per layout mode
  const fullItems = () => A.items.filter((x) => passF(x) && (!FS || !FS.about || FS.about.ids.has(x.id)));
  function layoutFull(force) { const list = fullItems(); FS.regions = [];
    let L; if (FS.group) { const g = Core.layoutGroups(list, (x) => cls(x).cat, { w: FW, h: FH, spread: FS.spread, order: A.tax.cats.map((c) => c.id) }); L = g.pos; FS.regions = g.regions; } else L = Core.layoutCards(list, { w: FW, h: FH, spread: FS.spread });
    FS.pos = {}; list.forEach((x) => { FS.pos[x.id] = (!force && FS.saved[x.id]) || L[x.id]; }); }
  function drawFull() {
    const ov = FS.ov, cards = $('#knFcards', ov), svg = $('#knFsvg', ov); const sel = FS.sel && get(FS.sel) ? FS.sel : null;
    const regs = FS.regions.map((r) => { const nd = A.tax.node.get(r.key) || { name: r.key, color: '#9AA3C7' }; return `<div class="kn-freg" style="left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px;--c:${nd.color}"><span>${esc(nd.name)} · ${r.count}</span></div>`; }).join('');
    cards.innerHTML = regs + fullItems().map((x) => { const p = FS.pos[x.id] || { x: 0, y: 0 }; const d = { name: (() => { const c = cls(x); return c.subName || c.catName; })() };
      return `<div class="kn-fc" data-id="${esc(x.id)}" style="left:${p.x - FW / 2}px;top:${p.y - FH / 2}px;--c:${colr(x)}"><div class="kn-fct">${esc(x.title)}</div><div class="kn-fcm"><span>${TYPE_NAME[x.type]} · ${esc(d.name)}</span>${x.links.length ? `<span title="${x.links.length} resources">🔗${x.links.length}</span>` : ''}</div><div class="kn-fcp"><i style="width:${x.meta.progress}%"></i></div></div>`; }).join('');
    let e = '<defs><marker id="knFa" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#c58cff"/></marker></defs>';
    FS.edges = [];
    for (const x of fullItems()) { if (x.parent && FS.pos[x.parent]) FS.edges.push({ a: x.parent, b: x.id, t: 'h' }); for (const r of x.rels) if (FS.pos[r.to]) FS.edges.push({ a: x.id, b: r.to, t: 'x', l: r.label }); }
    svg.innerHTML = e + FS.edges.map((ed, i) => `<g data-e="${i}"><path class="${ed.t === 'h' ? 'kn-eh' : 'kn-ex'}" ${ed.t === 'x' ? 'marker-end="url(#knFa)"' : ''}/>${ed.t === 'x' ? `<text class="kn-el">${esc(ed.l)}</text>` : ''}</g>`).join('');
    cards.querySelectorAll('.kn-fc').forEach((c) => c.addEventListener('pointerdown', (ev) => cardDown(ev, c)));
    cards.querySelectorAll('.kn-fc').forEach((c) => c.ondblclick = () => { const id = c.dataset.id; FS.close(); select(id, true); });
    $('#knFl', ov).innerHTML = A.colorBy === 'category' || A.colorBy === 'subcategory' ? catLegend(A.colorBy, fullItems()) : A.colorBy === 'type' || A.colorBy === 'custom' ? Object.entries(TYPE_NAME).map(([k, v]) => `<span><i style="background:${COL[k]}"></i>${v}</span>`).join('') : A.colorBy === 'status' ? Object.entries(Core.STATUS_COLORS).map(([k, c]) => `<span><i style="background:${c}"></i>${k}</span>`).join('') : A.colorBy === 'progress' ? '<span>0% <i style="width:90px;height:8px;border-radius:4px;background:linear-gradient(90deg,#E34B5E,#E6C84A,#4BD98E)"></i> 100%</span>' : '<span>colour follows each item’s first tag</span>';
    { let em = $('#knFem', ov); if (!fullItems().length) { if (!em) { em = document.createElement('div'); em.id = 'knFem'; em.className = 'kn-fem'; $('#knFv', ov).append(em); } em.innerHTML = `Nothing to show${FS.about ? ' about “' + esc(FS.about.q) + '”' : ''}${A.filter.cat ? ' in ' + esc(clsName({ catName: A.tax.node.get(A.filter.cat).name, subName: A.filter.sub ? A.tax.node.get(A.filter.sub).name : '' })) : ''}.<br><button class="b sm" id="knFemX">Show everything</button>`; $('#knFemX', em).onclick = () => { FS.about = null; aboutChip(); setFilter('', ''); }; } else if (em) em.remove(); }
    $('#knFinfo', ov).textContent = `${fullItems().length} cards · ${FS.edges.filter((e) => e.t === 'x').length} links · drag cards · scroll to zoom · double-click opens`;
    paintFull(); showFp();
  }
  function edgePath(a, b) { const A1 = FS.pos[a], B1 = FS.pos[b]; const dx = B1.x - A1.x, dy = B1.y - A1.y; const sx = Math.abs(dx) / (FW / 2 + 1e-6), sy = Math.abs(dy) / (FH / 2 + 1e-6); const f = (m) => 1 / Math.max(m, 1e-6);
    const k1 = Math.min(f(sx), f(sy)) * 1.0, ex = A1.x + dx * k1, ey = A1.y + dy * k1, ex2 = B1.x - dx * k1, ey2 = B1.y - dy * k1; const mx = (ex + ex2) / 2, my = (ey + ey2) / 2, nx = -dy * 0.12, ny = dx * 0.12; return { d: `M${ex},${ey} Q${mx + nx},${my + ny} ${ex2},${ey2}`, mx: mx + nx / 2, my: my + ny / 2 }; }
  function paintFull() {
    const ov = FS.ov, v = FS.v; $('#knFw', ov).style.transform = `translate(${v.x}px,${v.y}px) scale(${v.k})`; const view = $('#knFv', ov); view.style.backgroundSize = `${28 * v.k}px ${28 * v.k}px`; view.style.backgroundPosition = `${v.x}px ${v.y}px`; view.style.imageRendering = v.k >= 1.5 ? 'pixelated' : 'auto';
    const sel = FS.sel && get(FS.sel) ? FS.sel : null; const near = new Set(); ov.querySelectorAll('.kn-fc').forEach((c) => c.classList.toggle('core', !!(FS.about && FS.about.core.has(c.dataset.id)))); if (sel) { near.add(sel); const x = get(sel); if (x.parent) near.add(x.parent); A.items.forEach((o) => { if (o.parent === sel) near.add(o.id); }); x.rels.forEach((r) => near.add(r.to)); Core.incoming(A.items, sel).forEach((r) => near.add(r.from)); }
    const q = FS.q; const hit = (x) => !q || (x.title + ' ' + x.notes + ' ' + x.meta.tags.join(' ')).toLowerCase().includes(q) || !!(FS.semHits && FS.semHits.has(x.id));
    ov.querySelectorAll('.kn-fc').forEach((c) => { const x = get(c.dataset.id); const dim = (sel && !near.has(x.id)) || !hit(x); c.classList.toggle('dim', !!dim); c.classList.toggle('sel', x.id === sel); c.classList.toggle('hit', !!q && hit(x)); });
    ov.querySelectorAll('[data-e]').forEach((g) => { const ed = FS.edges[+g.dataset.e]; const pth = edgePath(ed.a, ed.b); const path = g.querySelector('path'); path.setAttribute('d', pth.d);
      const on = sel && (ed.a === sel || ed.b === sel); const dim = sel && !on; g.style.opacity = dim ? 0.12 : 1; path.style.stroke = ed.t === 'h' ? colr(get(ed.a)) : ''; path.style.strokeWidth = on ? 2.6 : ed.t === 'h' ? 1.6 : 1.3; path.style.strokeOpacity = ed.t === 'h' && !on ? 0.5 : 1;
      const tx = g.querySelector('text'); if (tx) { tx.setAttribute('x', pth.mx); tx.setAttribute('y', pth.my - 3); tx.style.display = FS.lbl && (on || v.k > 0.55) ? '' : 'none'; } });
  }
  function fitFull() { const view = $('#knFv', FS.ov), W = view.clientWidth, H = view.clientHeight; const P = Object.values(FS.pos); if (!P.length) return; const x0 = Math.min(...P.map((p) => p.x)) - FW, x1 = Math.max(...P.map((p) => p.x)) + FW, y0 = Math.min(...P.map((p) => p.y)) - FH * 1.5, y1 = Math.max(...P.map((p) => p.y)) + FH * 1.5; const k = Math.max(0.15, Math.min(W / (x1 - x0), H / (y1 - y0), 1.3)); FS.v = { k, x: W / 2 - k * (x0 + x1) / 2, y: H / 2 - k * (y0 + y1) / 2 }; paintFull(); }
  function centerOn(id) { const view = $('#knFv', FS.ov), p = FS.pos[id]; if (!p) return; const k = Math.max(FS.v.k, 0.9); FS.v = { k, x: view.clientWidth / 2 - k * p.x, y: view.clientHeight / 2 - k * p.y }; paintFull(); }
  function fdTable(x) {
    const vids = x.links.filter((l) => { const k = Core.linkKind(l.url); return k.kind === 'youtube' || k.kind === 'playlist' || k.kind === 'vimeo' || (k.embed && k.kind !== 'instagram'); });
    const rest = x.links.filter((l) => !vids.includes(l));
    const row = (h, body, n) => `<tr><th>${h}${n != null ? ` <small>${n}</small>` : ''}</th><td>${body}</td></tr>`;
    const notes = x.notes ? `<div class="kn-fnotes">${esc(x.notes).replace(/\n/g, '<br>')}</div>` : '<span class="kn-fnone">No notes yet</span>';
    const vt = (l) => { const yt = Core.linkKind(l.url).kind === 'youtube'; if (!(l.desc || l.text)) return yt ? `<div class="kn-fnone">${l.tk === 'none' ? 'No description or captions available for this video.' : 'Description / transcript not fetched yet.'}</div>` : '';
      return `<details class="kn-vt"><summary>${l.text ? (l.tk === 'auto captions' ? 'Transcript (auto captions)' : 'Transcript') : 'Description'}${l.text && l.desc ? ' + description' : ''}</summary>${l.desc ? `<div class="kn-vd">${esc(l.desc)}</div>` : ''}${l.text ? `<div class="kn-vx">${esc(l.text.slice(0, 5000))}${l.text.length > 5000 ? '…' : ''}</div>` : ''}</details>`; };
    const vbody = vids.length ? `<div class="kn-fvids">${vids.map((l) => pvCard(l.url, l.label) + vt(l)).join('')}</div>` : '<span class="kn-fnone">No videos</span>';
    const rbody = rest.length ? rest.map((l) => pvCard(l.url, l.label, true)).join('') : '<span class="kn-fnone">No other resources</span>';
    return `<table class="kn-ft"><tbody>${row('Notes', notes)}${row('Videos', vbody, vids.length)}${row('Resources', rbody, rest.length)}</tbody></table>`;
  }
  function showFp() { const fp = $('#knFp', FS.ov), x = FS.sel && get(FS.sel); if (!x) { fp.hidden = true; FS.ov.classList.remove('hasfp'); return; } const d = { name: clsName(cls(x)) }; const inc = Core.incoming(A.items, x.id);
    FS.ov.classList.add('hasfp'); fp.hidden = false; fp.innerHTML = `<div style="display:flex;gap:8px;align-items:center"><span class="kn-dot" style="background:${colr(x)}"></span><b style="flex:1;min-width:0">${esc(x.title)}</b><button class="b sm" id="knFpx">✕</button></div><div style="font-size:12px;color:var(--fg-3)">${TYPE_NAME[x.type]} · ${esc(d.name)} · ${x.meta.status} · ${x.meta.progress}%</div>
      <div style="font-size:12px">${x.rels.map((r) => `<span class="kn-chip" data-j="${esc(r.to)}"><i>${esc(r.label)}</i> → ${esc((get(r.to) || {}).title || '?')}</span>`).join('')}${inc.map((r) => `<span class="kn-chip" data-j="${esc(r.from)}">${esc((get(r.from) || {}).title || '?')} <i>${esc(r.label)}</i> →</span>`).join('')}</div>
      ${window.LGGuide ? window.LGGuide.card(x.topicRef, x.id) : ''}${fdTable(x)}
      <div class="kn-row" style="margin-top:8px"><button class="b pri sm" id="knFpo">Open editor</button><button class="b sm" id="knFpc">＋ Child</button></div>`;
    $('#knFpx', fp).onclick = () => { FS.sel = null; paintFull(); showFp(); if (!FS.jarHidden) drawJar(); }; $('#knFpo', fp).onclick = () => { const id = x.id; FS.close(); select(id, true); }; $('#knFpc', fp).onclick = () => { const it = create({ title: 'New item', type: 'topic', parent: x.id, order: kids(x.id).length }); A.sel = it.id; FS.sel = it.id; layoutFull(false); const pp = FS.pos[x.id]; FS.pos[it.id] = { x: pp.x + 30, y: pp.y + FH + 40 }; drawFull(); centerOn(it.id); toast('Added — open the editor to name it'); };
    fp.querySelectorAll('[data-j]').forEach((c) => c.onclick = () => { FS.sel = c.dataset.j; centerOn(c.dataset.j); showFp(); if (!FS.jarHidden) drawJar(); }); }
  function cardDown(ev, c) { if (ev.button) return; ev.stopPropagation(); const id = c.dataset.id, st = { x: ev.clientX, y: ev.clientY }, p0 = { ...FS.pos[id] }; let moved = false; c.setPointerCapture(ev.pointerId);
    const mv = (e) => { const dx = (e.clientX - st.x) / FS.v.k, dy = (e.clientY - st.y) / FS.v.k; if (Math.hypot(e.clientX - st.x, e.clientY - st.y) > 4) moved = true; if (moved) { FS.pos[id] = { x: Math.round(p0.x + dx), y: Math.round(p0.y + dy) }; c.style.left = FS.pos[id].x - FW / 2 + 'px'; c.style.top = FS.pos[id].y - FH / 2 + 'px'; paintFull(); } };
    const up = () => { c.removeEventListener('pointermove', mv); c.removeEventListener('pointerup', up); c.removeEventListener('pointercancel', up); if (moved) { FS.saved[id] = FS.pos[id]; LS.set(posKey(), FS.saved); } else { FS.sel = FS.sel === id ? null : id; A.sel = id; paintFull(); showFp(); if (!FS.jarHidden) drawJar(); } };
    c.addEventListener('pointermove', mv); c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up); }
  function panZoomFull() { const view = $('#knFv', FS.ov); const ptrs = new Map(); const rect = () => view.getBoundingClientRect(); const pt = (e) => { const r = rect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const zoomAt = (x, y, f) => { const v = FS.v, k = Math.max(0.12, Math.min(3, v.k * f)); f = k / v.k; v.x = x - (x - v.x) * f; v.y = y - (y - v.y) * f; v.k = k; };
    view.addEventListener('pointerdown', (e) => { if (e.target.closest('.kn-fc')) return; ptrs.set(e.pointerId, pt(e)); view.setPointerCapture(e.pointerId); });
    view.addEventListener('pointermove', (e) => { if (!ptrs.has(e.pointerId)) return; const prev = ptrs.get(e.pointerId), cur = pt(e); if (ptrs.size === 1) { FS.v.x += cur.x - prev.x; FS.v.y += cur.y - prev.y; } else if (ptrs.size === 2) { const o = [...ptrs.entries()].find(([id]) => id !== e.pointerId)[1]; zoomAt((cur.x + o.x) / 2, (cur.y + o.y) / 2, Math.hypot(cur.x - o.x, cur.y - o.y) / (Math.hypot(prev.x - o.x, prev.y - o.y) || 1)); } ptrs.set(e.pointerId, cur); paintFull(); });
    const end = (e) => { if (ptrs.size === 1 && ptrs.has(e.pointerId) && !FS.moved) { /* tap on empty canvas keeps selection */ } ptrs.delete(e.pointerId); };
    view.addEventListener('pointerup', end); view.addEventListener('pointercancel', end);
    view.addEventListener('wheel', (e) => { e.preventDefault(); const p = pt(e); zoomAt(p.x, p.y, e.deltaY < 0 ? 1.12 : 0.89); paintFull(); }, { passive: false }); }

  function captureModal() { K.openModal(`<h3>⚡ Quick capture → Inbox</h3><div class="kn" style="gap:8px"><textarea id="knCt" placeholder="Paste a link (YouTube, Instagram, article…) or jot a thought. Ctrl+Enter saves."></textarea><div style="display:flex;gap:6px;justify-content:flex-end"><button class="b" id="knCx">Cancel</button><button class="b pri" id="knCg">Save to Inbox</button></div><small style="color:var(--fg-3)">Lands under “Inbox” so you can triage it into the tree later.</small></div>`, () => {
    $('#knCx').onclick = () => K.closeModal(); const go = () => { capture($('#knCt').value); K.closeModal(); }; $('#knCg').onclick = go; $('#knCt').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) go(); }); }); }

  /* ------------------------------------------------------------------ view switching + wiring */
  function setView(v) { A.view = v; LS.set('knView', v); drawView(); if (v === '2d') setTimeout(fit, 80); }
  const sigOf = () => A.items.map((x) => x.id + '|' + x.parent + '|' + x.type + '|' + x.rels.map((r) => r.to + '>' + r.label).join(',')).join(';');
  function drawView() { A.sig = sigOf(); const st = $('#knStage'); ['2d', '3d', 'cards', 'tiles'].forEach((v) => st.classList.toggle('v-' + v, A.view === v)); $$('#knSeg button').forEach((b) => b.classList.toggle('on', b.dataset.v === A.view)); cancelAnimationFrame(T.raf); hideHc();
    if (A.view !== 'tiles' && FS && FS.embed) FS.close();
    if (A.view === '2d') drawGraph(true); else if (A.view === '3d') { build3d(); legend(); start3(); } else if (A.view === 'tiles') { if (!FS) openFull({ embed: true }); else { layoutFull(false); drawFull(); } } else drawCards(); }
  function drawAll() { drawCats(); drawTree(); drawItem(); drawView(); if (window.LGReelsUI && window.LGReelsUI.onGraph) window.LGReelsUI.onGraph(); }
  function syncUi() { $('#knSpd').value = ui.speed; $('#knSpdV').textContent = Number(ui.speed).toFixed(1) + '×'; $('#knFx').textContent = '✨ FX: ' + (ui.fx ? 'on' : 'off'); $('#knAuto').textContent = 'Auto-rotate: ' + (ui.auto ? 'on' : 'off'); }
  function wire() {
    $('#knQ').addEventListener('input', onQuery); $('#knQ').addEventListener('focus', () => { if ($('#knQ').value.trim()) $('#knSo').classList.add('show'); });
    $('#knFs').onclick = () => openFull({ embed: false }); $('#knRv').onclick = reviewModal; $('#knIn').onclick = insightsModal; $('#knCo').onclick = () => (window.LGReelsUI ? window.LGReelsUI.openCourse({}) : toast('Course is still loading — try again in a second.')); $('#knNb').onclick = menu;
    $('#knSx').onclick = closeSearch; $('#knNew').onclick = () => addItem(null); $('#knCap').onclick = captureModal; $('#knMenu').onclick = menu; $('#knUndo').onclick = undo;
    $$('#knSeg button').forEach((b) => b.onclick = () => setView(b.dataset.v)); $$('#knSub button').forEach((b) => b.onclick = () => pane(b.dataset.p));
    $('#knFocus').onclick = (e) => { A.focus = !A.focus; e.target.textContent = 'Focus: ' + (A.focus ? 'selected + neighbours' : 'all'); G.moved = false; drawView(); };
    $('#knLbl').onclick = (e) => { A.lbl = !A.lbl; e.target.textContent = 'Labels: ' + (A.lbl ? 'on' : 'off'); if (A.view === '2d') drawGraph(false); };
    $('#knFit').onclick = fit; $('#knCb').value = A.colorBy; $('#knCb').onchange = (e) => { A.colorBy = e.target.value; LS.set('knColorBy', A.colorBy); drawAll(); };
    $('#knAuto').onclick = () => { ui.auto = !ui.auto; syncUi(); saveUi(); }; $('#knSpd').oninput = (e) => { ui.speed = +e.target.value; if (ui.speed > 0) ui.auto = true; syncUi(); saveUi(); };
    $('#knDir').onclick = () => { ui.dir *= -1; saveUi(); }; $('#knFx').onclick = () => { ui.fx = !ui.fx; syncUi(); saveUi(); };
    wirePanZoom(); wire3(); syncUi();
    addEventListener('keydown', (e) => { if (S.tab !== 'atlas') return; if (e.key === 'Escape') closeSearch(); const typing = /INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName || ''); if (!typing && !e.ctrlKey && !e.metaKey && e.key === '/') { e.preventDefault(); $('#knQ').focus(); } if (!typing && !e.ctrlKey && !e.metaKey && e.key === 'n' && $('#modal') && $('#modal').hidden) { e.preventDefault(); addItem(null); } if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !/INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName || '')) { e.preventDefault(); undo(); } });
    addEventListener('resize', () => { if (S.tab === 'atlas' && A.view === '2d') setTimeout(fit, 80); });
  }

  /* ------------------------------------------------------------------ renderer (called by the app on every data change) */
  K.renderers.push(function atlas_() {
    if (S.tab !== 'atlas') { cancelAnimationFrame(T.raf); hideHc(); if (FS && FS.embed) FS.close(); return; }
    shell(); if (!A.built) return; refresh();
    if (window.LGSemantic && A.items.length && A.primed !== A.items.length) { A.primed = A.items.length; window.LGSemantic.prime(semDocs()); }
    drawCats(); drawTree(); drawItem();
    const sig = sigOf();
    if (A.view === 'cards') drawCards();
    else if (A.view === 'tiles') { if (!FS) openFull({ embed: true }); else if (sig !== A.sig) { A.sig = sig; layoutFull(false); drawFull(); } }
    else if (sig !== A.sig) { A.sig = sig; if (A.view === '2d') drawGraph(true); else { build3d(); start3(); } }
    else if (A.view === '2d') { relabel(); relabelEdges(); }
    else if (!T.raf) start3();
    updUndo(); nbBadge(); autoMirror(); const rv = $('#knRv'); if (rv) rv.textContent = '🔁 Review' + (A.items.filter(isDue).length ? ' (' + A.items.filter(isDue).length + ')' : ''); });
  A.api = { refresh, create, edit, editMany, remove, undo, capture, select, setView, get, Core, setFilter, openFull, tilesAbout: (q) => (FS ? setAbout(q) : Promise.resolve([])) };
  render();
})();
