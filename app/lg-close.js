/* Learning Galaxy — one consistent way out of everything (phone-first).
 *  - Every pop-up / overlay gets a large ✕ (modals, the ⚡ App panel, command bar, Atlas search, full-screen map, hover cards, labs…).
 *  - The phone/browser Back button closes the top-most overlay instead of leaving the app.
 *  - Esc does the same on a PC.
 * Overlays are declared once in OVERLAYS (top-most first); each says how to tell it is open and how to close it. */
(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const vis = (el) => !!el && !el.hidden && el.isConnected && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden';
  const click = (sel) => () => { const b = $(sel); if (b) b.click(); };
  const call = (name, fallback) => () => { if (typeof window[name] === 'function') window[name](); else if (fallback) fallback(); };
  const OVERLAYS = [
    { id: 'confirm', open: () => vis($('#modal')) && !!$('#agYes'), close: click('#agNo') },
    { id: 'modal', open: () => vis($('#modal')), close: call('closeModal', () => { $('#modal').hidden = true; const s = $('#scrim'); if (s) s.hidden = true; }) },
    { id: 'panel', open: () => !!$('.lg-panel') && vis($('.lg-panel')), close: () => { const m = $('.lg-panel'); const host = m && m.closest('.modal[data-lgclose]'); if (host) host.dispatchEvent(new MouseEvent('click', { bubbles: true })); } },
    { id: 'cmd', open: () => vis($('#cmd')), close: call('cmdClose', () => { $('#cmd').hidden = true; }) },
    { id: 'course', open: () => !!$('#lgCourse'), close: click('#lgCourseX') },
    { id: 'fullAtlas', open: () => !!$('#knFull') && !$('#knFull').classList.contains('embed'), close: click('#knFx2') },
    { id: 'atlasSearch', open: () => !!$('#knSo.show'), close: click('#knSx') },
    { id: 'atlasCard', open: () => { const h = $('#knHc'); return !!h && h.classList.contains('pin') && h.style.display === 'block'; }, close: click('#knHx') },
    { id: 'mission', open: () => vis($('#lgMission')), close: () => window.LGMission.close() },
    { id: 'personas', open: () => vis($('#jPersonas')), close: () => { $('#jPersonas').hidden = true; } },
    { id: 'battle', open: () => vis($('#battle')), close: click('#btClose') },
    { id: 'lab', open: () => vis($('#lab')), close: click('#labClose') },
    { id: 'attention', open: () => vis($('#att')), close: click('#atClose') },
    { id: 'brainPanel', open: () => innerWidth <= 900 && vis($('#smPanel')), close: click('#smX') },
    { id: 'jarvis', open: () => innerWidth <= 1100 && !!$('#jarvis') && !$('#jarvis').hasAttribute('data-closed') && document.body.classList.contains('jopen'), close: call('closeJarvis') },
  ];
  const top = () => OVERLAYS.find((o) => { try { return o.open(); } catch (e) { return false; } });
  window.LGClose = { top: () => (top() || {}).id || null, closeTop: () => { const o = top(); if (o) { o.close(); return o.id; } return null; }, list: () => OVERLAYS.filter((o) => { try { return o.open(); } catch (e) { return false; } }).map((o) => o.id) };

  /* ---------- ✕ buttons where they are missing ---------- */
  const css = document.createElement('style');
  css.textContent = `.lgx{position:sticky;top:0;float:right;align-self:flex-end;z-index:5;margin:-8px -8px -44px auto;width:40px;height:40px;min-width:40px;border-radius:50%;border:1px solid var(--line,#333);background:var(--panel,#1c1d26);color:var(--fg,#eee);font:600 20px/1 system-ui,sans-serif;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;flex:none}
.lgx:hover{border-color:var(--accent,#7c9cff)}.lgx:active{transform:scale(.94)}
.cmd-box{position:relative}.cmd-box>.lgx{position:absolute;top:8px;right:8px;margin:0;float:none}
.j-personas{position:relative}.j-personas>.lgx{position:absolute;top:4px;right:4px;margin:0;float:none;width:34px;height:34px;min-width:34px;font-size:17px}
@media (max-width:700px){.lgx{width:44px;height:44px;min-width:44px;font-size:22px}}`;
  document.head.appendChild(css);
  function xbtn(onClick, label) { const b = document.createElement('button'); b.type = 'button'; b.className = 'lgx'; b.setAttribute('aria-label', label || 'Close'); b.title = 'Close'; b.textContent = '✕'; b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); onClick(); }); return b; }
  function ensure() {
    const m = $('#mcard'); if (m && vis($('#modal')) && !m.querySelector(':scope > .lgx')) m.prepend(xbtn(() => { const o = OVERLAYS.find((x) => x.id === (($('#agYes') && 'confirm') || 'modal')); o.close(); }));
    const p = $('.lg-panel'); if (p && !p.querySelector(':scope > .lgx')) p.prepend(xbtn(OVERLAYS.find((x) => x.id === 'panel').close, 'Close settings'));
    const c = $('#cmd .cmd-box'); if (c && !c.querySelector(':scope > .lgx')) c.append(xbtn(OVERLAYS.find((x) => x.id === 'cmd').close, 'Close command bar'));
    const j = $('#jPersonas'); if (j && vis(j) && !j.querySelector(':scope > .lgx')) j.prepend(xbtn(() => { j.hidden = true; }, 'Close'));
  }

  /* ---------- Back button + Esc ---------- */
  let pushed = 0, skip = 0;
  function sync() {
    ensure();
    const n = OVERLAYS.filter((o) => { try { return o.open(); } catch (e) { return false; } }).length;
    if (n > pushed) { for (; pushed < n; pushed++) history.pushState({ lgov: pushed + 1 }, ''); }
    else if (n < pushed) { const d = pushed - n; pushed = n; skip += d; history.go(-d); }
  }
  addEventListener('popstate', () => {
    if (skip > 0) { skip--; return; }
    if (pushed > 0) pushed--;
    const o = top(); if (o) { o.close(); setTimeout(sync, 60); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    const t = (document.activeElement || {}).tagName || ''; if (/INPUT|TEXTAREA|SELECT/.test(t) && document.activeElement.value) return; // first Esc clears the field
    const o = top(); if (o && !['modal', 'panel', 'cmd', 'fullAtlas'].includes(o.id)) { o.close(); } // those handle Esc themselves
  });
  let pend = 0; const busyArea = (r) => { const el = r.target.nodeType === 1 ? r.target : r.target.parentElement; return !!(el && el.closest && el.closest('.kn-fworld,.kn-view,#smMap,canvas,.j-log,#jLog')); };
  const mo = new MutationObserver((recs) => { if (recs.every(busyArea)) return; if (pend) return; pend = requestAnimationFrame(() => { pend = 0; sync(); }); });
  const start = () => { mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'class', 'style', 'data-closed'] }); sync(); };
  if (document.body) start(); else addEventListener('DOMContentLoaded', start);
  // rAF may be paused in background tabs; keep things consistent anyway
  setInterval(() => { if (!pend) sync(); }, 1500);
})();
