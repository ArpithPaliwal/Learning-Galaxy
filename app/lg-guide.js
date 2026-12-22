/* Learning Galaxy — Study guide: "know first", one place to start, and everything else folded away.
 * Shown in the Brain drawer, the Atlas item panels, Mission lessons and as ready-made tracks in Courses. Data: study-guide.json. */
(function () {
  'use strict';
  const K = window.LGCore, G = window.LGGuideCore; if (!K || !G) return;
  const { C, S, put, esc, slug, rid, nowIso, LS, toast, openModal, closeModal } = K;
  const $ = (s, r = document) => r.querySelector(s);
  const css = document.createElement('style');
  css.textContent = `
.sg{display:flex;flex-direction:column;gap:9px;margin:4px 0;padding:14px;border-radius:14px;border:1px solid var(--line);background:color-mix(in srgb,var(--accent) 7%,transparent);color:var(--fg)}
.sg p{margin:0;font-size:14px;line-height:1.5}.sg a{color:inherit;text-decoration:none}
.sg-go{display:flex;gap:12px;align-items:center;padding:8px;border-radius:12px;border:1px solid var(--line);min-width:0}.sg-go:hover,.sg-l:hover{border-color:var(--accent)}
.sg-go img,.sg-go i{flex:none;width:104px;aspect-ratio:16/9;object-fit:cover;border-radius:8px;background:var(--panel-2);display:grid;place-items:center;font-style:normal;font-size:22px}
.sg-go b{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:14.5px;line-height:1.35}.sg-go>span{min-width:0}
.sg small{display:block;color:var(--fg-2);font-size:12.5px;margin-top:2px}
.sg summary{cursor:pointer;min-height:36px;display:flex;align-items:center;font-size:14px;color:var(--fg-2)}.sg summary::before{content:"▸";margin-right:8px}.sg details[open] summary::before{content:"▾"}
.sg-l{display:block;padding:9px 11px;margin-bottom:6px;border-radius:10px;border:1px solid var(--line);font-size:14px;line-height:1.35}
.sg [data-sg-host]{align-self:flex-start}
.sg-t{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:10px}
.sg-t button{text-align:left;padding:14px;border-radius:14px;border:1px solid var(--line);background:var(--panel);color:var(--fg);cursor:pointer;font:inherit}.sg-t button:hover{border-color:var(--accent)}
.sg-t b{display:block;font-size:15px}.sg-t span{display:block;margin-top:4px;font-size:13px;line-height:1.4;color:var(--fg-2)}`;
  document.head.appendChild(css);

  let g = null;
  const uh = () => LS.get('udemyHost', '');
  const vid = (u) => (u.match(/[?&]v=([\w-]{11})/) || [])[1];
  const ext = 'target="_blank" rel="noopener"';
  const line = (i) => `<a class="sg-l" href="${esc(i.url)}" ${ext}>${esc(i.title)}<small>${esc(i.by)} · ${G.length(i)}</small></a>`;
  const udemy = (us) => us.map((u) => `<a class="sg-l" href="${esc(G.udemyUrl(u.slug, uh()))}" ${ext}>${esc(u.title)}<small>Udemy${u.note ? ' · ★ ' + esc(u.note) : ''}</small></a>`).join('')
    + `<button class="btn small ghost" data-sg-host>${uh() ? 'Opens on ' + esc(uh()) : 'Use my company’s Udemy'}</button>`;

  function card(...ids) {
    const e = G.entry(g, ...ids); if (!e || !e.start) return '';
    const s = e.start, v = vid(s.url);
    return `<section class="sg"><span class="label">Study guide</span><p><b>Know first:</b> ${esc(e.know)}</p>
<a class="sg-go" href="${esc(s.url)}" ${ext}>${v ? `<img src="https://i.ytimg.com/vi/${v}/mqdefault.jpg" alt="" loading="lazy">` : `<i aria-hidden="true">${s.list ? '▶' : '↗'}</i>`}<span><small>Start here</small><b>${esc(s.title)}</b><small>${esc(s.by)} · ${G.length(s)}</small></span></a>
${e.more.length ? `<details><summary>Go deeper (${e.more.length})</summary>${e.more.map(line).join('')}</details>` : ''}${e.udemy.length ? `<details><summary>Udemy (${e.udemy.length})</summary>${udemy(e.udemy)}</details>` : ''}</section>`;
  }

  /* ---------- ready-made tracks in Courses ---------- */
  const track = (id) => g && g.tracks.find((t) => t.id === id);
  const mine = (id) => [...C('courses').values()].find((c) => c.track === id && c.status !== 'archived');
  /** Udemy pick for a course made from a track; '' for any other course. */
  function trackNote(id) { const t = track(id); return t ? `<section class="sg" style="margin-top:14px"><span class="label">Udemy for this track</span><p><b>Know first:</b> ${esc(t.know)}</p>${udemy([g.udemy[t.udemy]])}</section>` : ''; }
  function openTrack(id) {
    const t = track(id), have = mine(id);
    openModal(`<h3>${esc(t.title)}</h3><p>${esc(t.sum)}</p>${trackNote(id)}
<ol style="padding-left:20px;line-height:1.5">${t.modules.map((m) => `<li style="margin:8px 0"><b>${esc(m.t)}</b><br>${esc(m.goal)} <span class="faint">${m.topics.length} lesson${m.topics.length === 1 ? '' : 's'}</span></li>`).join('')}</ol><p><b>Project:</b> ${esc(t.project)}</p>
<div class="row"><button class="btn primary" id="sgAdd">${have ? 'Open my course' : 'Add to my courses'}</button></div>`, () => {
      $('#sgAdd').onclick = async () => {
        let cid = have && have.id;
        if (!cid) { if (!S.db) return toast('Your data store is not connected.'); cid = slug(t.title) + '-' + rid(); await put('courses', cid, G.course(g, id, nowIso())); }
        closeModal(); S.course = cid; K.setTab('courses');
      };
    });
  }
  const box = document.createElement('div'); box.id = 'sgTracks'; box.hidden = true;
  const list = $('#coursesList'); if (list) list.prepend(box);
  let last = '';
  function draw() {
    if (S.tab !== 'courses' || !g) return;
    const html = `<div class="sec-h"><h3>Ready-made tracks</h3></div><div class="sg-t">${g.tracks.map((t) => `<button data-sg-track="${esc(t.id)}"><b>${esc(t.title)}</b><span>${mine(t.id) ? '✓ In your courses' : esc(t.sum)}</span></button>`).join('')}</div><div style="height:22px"></div>`;
    if (html !== last) { last = html; box.innerHTML = html; } box.hidden = false;
  }
  K.renderers.push(draw);

  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-sg-track]'); if (t) return openTrack(t.dataset.sgTrack);
    if (!e.target.closest('[data-sg-host]')) return;
    const v = prompt('Open any course on your company’s Udemy site and paste its address here. Leave empty for the normal site.', uh()); if (v === null) return;
    const h = G.host(v); if (v.trim() && !h) return toast('That is not a Udemy address. It should look like company.udemy.com.');
    LS.set('udemyHost', h === 'www.udemy.com' ? '' : h);
    document.querySelectorAll('.sg a[href*="udemy.com/course/"]').forEach((a) => { a.href = G.udemyUrl(a.pathname.split('/')[2], h); });
    document.querySelectorAll('[data-sg-host]').forEach((b) => { b.textContent = uh() ? 'Opens on ' + uh() : 'Use my company’s Udemy'; });
    toast(uh() ? 'Udemy links now open on ' + uh() + '.' : 'Udemy links open on the normal site.');
  });

  window.LGGuide = { card, trackNote, links: (...ids) => G.links(g, ...ids), know: (...ids) => (G.entry(g, ...ids) || {}).know || '' };
  fetch('study-guide.json').then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then((d) => { g = d; K.render(); }).catch((e) => console.warn('study guide', e));
})();
