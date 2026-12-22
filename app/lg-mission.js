/* Learning Galaxy — Mission: pick a destination, see the route as a constellation on Today, and work one stop at a time
 * (learn → recall → lock in). The goal lives in meta/mission, so it syncs. Topics stay owned by the Brain.
 * Talks to the app only through window.LGCore. */
(function () {
  'use strict';
  const K = window.LGCore, M = window.LGMissionCore; if (!K || !M) return;
  const { S, C, put, patch, esc, md, today, nowIso, LS, toast } = K;
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const css = document.createElement('style');
  css.textContent = `
#msHost{margin-bottom:16px}
.ms{--a:#7be0ff;--w:#ffd27a;position:relative;overflow:hidden;color:#eef5ff;border-radius:var(--r-lg,18px);border:1px solid rgb(150 190 255 / .2);padding:20px 22px;background:radial-gradient(600px 260px at 92% 0%,rgb(124 108 242 / .38),transparent 70%),radial-gradient(500px 240px at 5% 100%,rgb(34 160 238 / .28),transparent 70%),#070f26}
.ms-top{display:flex;justify-content:space-between;gap:14px;align-items:flex-start;flex-wrap:wrap}
.ms h2{margin:2px 0 0;font-size:clamp(20px,3vw,27px);color:#fff}.ms small,.ms .dim{color:#a9bbdf}.ms small{font-size:13px}
.ms .btn{background:rgb(255 255 255 / .08);border-color:rgb(170 200 255 / .25);color:#eef5ff}.ms .btn.primary{background:var(--a);color:#04182a;border-color:transparent}
.ms-sky{overflow-x:auto;margin:8px -22px;padding:0 22px;scrollbar-width:none}.ms-sky::-webkit-scrollbar{display:none}
.ms-sky svg{display:block}.ms-sky g[data-t]{cursor:pointer}.ms-sky g:focus-visible{outline:none}.ms-sky g:focus-visible .core{stroke:#fff;stroke-width:3}
.ms-sky text{font:600 11.5px var(--f-body,sans-serif);fill:#a9bbdf}.ms-sky .cur text{fill:#fff}.ms-sky .ok text{fill:#cfeeff}
.ms-sky .halo{transform-box:fill-box;transform-origin:center;animation:msp 2.4s ease-out infinite}@keyframes msp{from{transform:scale(.6);opacity:.8}to{transform:scale(2);opacity:0}}
.ms-next{display:flex;gap:14px;align-items:center;justify-content:space-between;flex-wrap:wrap}.ms-next>div:first-child{flex:1 1 260px;min-width:0}.ms-next b{font-size:17px}
.ms-pick{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin:14px 0}
.ms-pick button{text-align:left;padding:14px;border-radius:14px;border:1px solid rgb(170 200 255 / .22);background:rgb(255 255 255 / .05);color:#fff;font:600 15px/1.35 var(--f-body,sans-serif);cursor:pointer}.ms-pick button:hover{border-color:var(--a)}.ms-pick small{display:block;margin-top:5px;font-weight:500}
.ms select{width:100%;max-width:420px;min-height:42px;border-radius:12px;padding:8px 12px;background:#101c3d;color:#eef5ff;border:1px solid rgb(170 200 255 / .25);font:500 14px var(--f-body,sans-serif)}
#lgMission{position:fixed;inset:0;z-index:60;overflow:auto;border:0;border-radius:0;padding:max(14px,env(safe-area-inset-top)) 16px max(24px,env(safe-area-inset-bottom))}
#lgMission[hidden]{display:none}.ms-in{max-width:980px;margin:0 auto;display:flex;flex-direction:column;gap:16px}
.ms-x{width:44px;height:44px;flex:none;border-radius:50%;border:1px solid rgb(170 200 255 / .3);background:rgb(255 255 255 / .07);color:#fff;font-size:19px;cursor:pointer}
.ms-steps{display:flex;gap:8px}.ms-steps span{flex:1;padding-top:8px;border-top:3px solid rgb(255 255 255 / .16);font-size:13px;color:#a9bbdf}.ms-steps .on{border-color:var(--a);color:#fff}
.ms-vid{aspect-ratio:16/9;width:100%;border:0;border-radius:16px;background:#000}
.ms-les{display:flex;flex-direction:column;gap:6px}.ms-les button,.ms-les a{display:block;text-align:left;padding:11px 14px;border-radius:12px;border:1px solid rgb(170 200 255 / .16);background:rgb(255 255 255 / .04);color:#dfe9ff;font:500 14px/1.4 var(--f-body,sans-serif);text-decoration:none;cursor:pointer}.ms-les .on{border-color:var(--a);color:#fff}
#lgMission textarea{width:100%;min-height:170px;border-radius:14px;padding:14px;background:rgb(255 255 255 / .06);color:#fff;border:1px solid rgb(170 200 255 / .28);font:400 16px/1.55 var(--f-body,sans-serif);resize:vertical}
.ms-ref{padding:14px 16px;border-radius:14px;background:rgb(255 255 255 / .05);color:#dfe9ff}.ms-row{display:flex;gap:10px;flex-wrap:wrap}
.ms-win{text-align:center;padding:9vh 0}.ms-win .star{font-size:74px;line-height:1;color:var(--w);text-shadow:0 0 40px var(--w);animation:msw .7s cubic-bezier(.2,1.6,.4,1)}@keyframes msw{from{transform:scale(0) rotate(-90deg)}}
.ms-win .ms-row{justify-content:center;margin-top:20px}
@media (prefers-reduced-motion:reduce){.ms-sky .halo,.ms-win .star{animation:none}}`;
  document.head.appendChild(css);

  const host = document.createElement('div'); host.id = 'msHost';
  const grid = $('#v-today .grid2'); if (!grid) return; grid.before(host);
  const over = document.createElement('div'); over.id = 'lgMission'; over.className = 'ms'; over.hidden = true;
  over.setAttribute('role', 'dialog'); over.setAttribute('aria-modal', 'true'); over.setAttribute('aria-label', 'Mission stop'); document.body.appendChild(over);

  const goalId = () => (C('meta').get('mission') || {}).goal || '';
  const setGoal = (id) => { picking = false; return put('meta', 'mission', { goal: id, at: nowIso() }); };
  const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
  let picking = false, last = '';

  /* ---------- the constellation ---------- */
  function sky(stops, cur) {
    const gap = 104, w = Math.max(stops.length * gap, 300), at = (i) => [gap / 2 + i * gap, 58 + Math.sin(i * 1.25) * 24];
    const lines = stops.slice(1).map((t, i) => { const [a, b] = at(i), [c, d] = at(i + 1), ok = M.done(stops[i]) && M.done(t); return `<line x1="${a}" y1="${b}" x2="${c}" y2="${d}" stroke="${ok ? '#7be0ff' : '#5c74a8'}" stroke-width="${ok ? 2 : 1.3}" ${ok ? '' : 'stroke-dasharray="3 6"'}/>`; }).join('');
    const stars = stops.map((t, i) => { const [x, y] = at(i), ok = M.done(t), now = cur && t.id === cur.id, end = i === stops.length - 1;
      return `<g data-t="${esc(t.id)}" role="button" tabindex="0" class="${ok ? 'ok' : ''} ${now ? 'cur' : ''}" aria-label="${esc(t.title)}: ${ok ? 'learned' : now ? 'current stop' : 'ahead'}"><title>${esc(t.title)}</title><rect x="${x - gap / 2}" y="0" width="${gap}" height="136" fill="transparent"/>${now ? `<circle class="halo" cx="${x}" cy="${y}" r="13" fill="none" stroke="#7be0ff" stroke-width="2"/>` : ''}${ok || now ? `<circle cx="${x}" cy="${y}" r="17" fill="${end ? '#ffd27a' : '#7be0ff'}" opacity=".16"/>` : ''}<circle class="core" cx="${x}" cy="${y}" r="${end ? 10 : now ? 9 : 6.5}" fill="${ok ? '#7be0ff' : now ? '#fff' : '#101c3d'}" stroke="${end ? '#ffd27a' : '#7be0ff'}" stroke-width="2" ${ok || now || end ? '' : 'opacity=".65"'}/><text x="${x}" y="${y + 34}" text-anchor="middle">${esc(cut(t.title, 16))}</text></g>`; }).join('');
    return `<div class="ms-sky"><svg width="${w}" height="136" viewBox="0 0 ${w} 136" role="group" aria-label="Route, ${stops.length} stops">${lines}${stars}</svg></div>`;
  }

  function pickHtml() {
    const T = C('topics'), all = [...T.values()].filter((t) => !t.hidden && t.status !== 'suggested' && !M.done(t)).sort((a, b) => a.title.localeCompare(b.title));
    return `<div class="ms-top"><div><small>Mission</small><h2>Where do you want to get to?</h2><div class="dim">Pick a destination. You get the shortest route there, one stop at a time.</div></div>${goalId() ? '<button class="btn small" id="msBack">Cancel</button>' : ''}</div>
<div class="ms-pick">${M.suggest(T).map(({ t, left }) => `<button data-g="${esc(t.id)}">${esc(t.title)}<small>${left} stop${left === 1 ? '' : 's'} from here</small></button>`).join('')}</div>
<select id="msAll" aria-label="Any other topic"><option value="">Any other topic…</option>${all.map((t) => `<option value="${esc(t.id)}">${esc(t.title)}</option>`).join('')}</select>`;
  }

  function draw() {
    if (S.tab !== 'today') return;
    const T = C('topics'), goal = goalId(), stops = goal ? M.route(T, goal) : [];
    const ready = S.loaded.topics && S.loaded.meta && T.size > 0; host.hidden = !ready; if (!ready) return;
    const pick = picking || !stops.length, cur = M.nextStop(stops), nowCard = $('#nowCard');
    if (nowCard) nowCard.style.display = !pick && cur && $('#nowPlan', nowCard) ? 'none' : ''; // the mission replaces "Nothing planned yet"
    let html;
    if (pick) html = pickHtml();
    else {
      const n = stops.filter(M.done).length, e = M.eta(stops, today()), un = cur ? M.unlocks(T, cur.id) : [];
      html = `<div class="ms-top"><div><small>Mission · ${n} of ${stops.length} stops${e ? ` · about ${e.weeks} week${e.weeks === 1 ? '' : 's'} left at your pace` : ''}</small><h2>${esc(stops[stops.length - 1].title)}</h2></div><button class="btn small" id="msChange">Change</button></div>${sky(stops, cur)}
<div class="ms-next">${cur ? `<div><small>${cur.status === 'learning' ? 'Continue' : 'Next stop'}</small><br><b>${esc(cur.title)}</b><div class="dim">${esc(cur.why || '')}${un.length ? ` <span style="color:var(--a)">Unlocks ${esc(un.slice(0, 2).map((t) => t.title).join(', '))}${un.length > 2 ? ` +${un.length - 2}` : ''}.</span>` : ''}</div></div><button class="btn primary" id="msGo">▶ ${cur.status === 'learning' ? 'Continue' : 'Start'}</button>` : '<div><b>✦ Destination reached.</b><div class="dim">Every stop on this route is learned. Pick the next one.</div></div><button class="btn primary" id="msNew">New mission</button>'}</div>`;
    }
    if (html === last) return; last = html; // unrelated syncs must not reset the scroll position or an open select
    host.innerHTML = `<section class="ms">${html}</section>`;
    $$('[data-g]', host).forEach((b) => { b.onclick = () => setGoal(b.dataset.g); });
    const on = (id, f) => { const b = $('#' + id, host); if (b) b.onclick = f; };
    on('msBack', () => { picking = false; draw(); }); on('msChange', () => { picking = true; draw(); }); on('msNew', () => { picking = true; draw(); }); on('msGo', () => open(cur.id));
    const sel = $('#msAll', host); if (sel) sel.onchange = () => { if (sel.value) setGoal(sel.value); };
    $$('g[data-t]', host).forEach((g) => { const go = () => { const t = C('topics').get(g.dataset.t); if (M.done(t)) window.LGBrain.open(t.id); else open(t.id); }; g.onclick = go; g.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } }; });
    const box = $('.ms-sky', host); if (box && cur) box.scrollLeft = stops.indexOf(cur) * 104 - box.clientWidth / 2 + 52;
  }
  K.renderers.push(draw);

  /* ---------- one stop: learn → recall → lock in ---------- */
  let back = null;
  function close() { if (over.hidden) return; over.hidden = true; over.innerHTML = ''; document.documentElement.style.overflow = ''; if (back && back.isConnected) back.focus(); K.render(); }
  function frame(t, step, body) {
    over.innerHTML = `<div class="ms-in"><div class="ms-top" style="flex-wrap:nowrap"><div><small>Mission stop</small><h2>${esc(t.title)}</h2></div><button class="ms-x" id="msX" aria-label="Close">✕</button></div>${step ? `<div class="ms-steps">${['Learn', 'Recall', 'Lock in'].map((s, i) => `<span class="${i < step ? 'on' : ''}">${s}</span>`).join('')}</div>` : ''}${body}</div>`;
    over.scrollTop = 0; $('#msX').onclick = close;
  }
  function open(id) {
    const t = C('topics').get(id); if (!t) return;
    if (over.hidden) back = document.activeElement;
    over.hidden = false; document.documentElement.style.overflow = 'hidden'; learn(t, 0); $('#msX').focus();
  }
  function learn(t, pick) {
    const sg = window.LGGuide, know = sg ? sg.know(t.id) : '', ls = M.lessons(t, C('knowledge').values(), sg ? sg.links(t.id) : []), cut4 = Math.max(4, pick + 1), cur = ls[pick] && ls[pick].embed ? ls[pick] : null;
    const rows = ls.map((l, i) => (l.embed ? `<button data-l="${i}" class="${i === pick ? 'on' : ''}">▶ ${esc(l.label)}</button>` : `<a href="${esc(l.url)}" target="_blank" rel="noopener">↗ ${esc(l.label)}</a>`));
    frame(t, 1, `<div class="dim">${esc(t.why || '')}</div>${know ? `<div><b>Know first:</b> ${esc(know)}</div>` : ''}${cur ? `<iframe class="ms-vid" src="${esc(cur.embed)}" title="${esc(cur.label)}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>` : ''}
<div class="ms-les">${rows.slice(0, cut4).join('') + (rows.length > cut4 ? `<details><summary class="dim" style="cursor:pointer;padding:10px 0">${rows.length - cut4} more</summary><div class="ms-les">${rows.slice(cut4).join('')}</div></details>` : '') || `<a href="https://www.youtube.com/results?search_query=${encodeURIComponent(t.title + ' explained')}" target="_blank" rel="noopener">↗ No lesson saved here yet. Search YouTube for “${esc(t.title)}”</a>`}</div>
<div class="ms-row"><button class="btn primary" id="msRec">I'm ready to recall it</button><button class="btn" id="msFoc">◷ Focus timer</button><button class="btn" id="msEd">Open topic</button></div>`);
    $$('[data-l]', over).forEach((b) => { b.onclick = () => learn(t, +b.dataset.l); });
    $('#msRec').onclick = () => recall(t); $('#msFoc').onclick = () => { close(); K.focusPicker(t.title, '', 25); }; $('#msEd').onclick = () => { close(); window.LGBrain.open(t.id); };
  }
  function recall(t) {
    const key = 'msDraft.' + t.id;
    frame(t, 2, `<div>Without looking back: what is it, why does it matter, and one example?</div><textarea id="msA" aria-label="Your explanation" placeholder="In your own words…">${esc(LS.get(key, ''))}</textarea><div class="ms-row"><button class="btn primary" id="msCk">Check myself</button><button class="btn" id="msRe">Back to the lesson</button></div>`);
    const a = $('#msA'); a.focus(); a.oninput = () => LS.set(key, a.value); $('#msRe').onclick = () => learn(t, 0);
    $('#msCk').onclick = () => { if (a.value.trim().length < 20) { toast('Write a sentence or two first. That is the part that makes it stick.'); a.focus(); return; } lock(t, a.value.trim(), key); };
  }
  function lock(t, answer, key) {
    frame(t, 3, `<div class="ms-ref"><small>You wrote</small><div style="white-space:pre-wrap">${esc(answer)}</div></div><div class="ms-ref"><small>It should cover</small><div>${esc(t.why || 'No summary saved for this topic.')}</div>${t.explain ? `<div class="md">${md(t.explain)}</div>` : ''}</div>
<div>How well did you know it?</div><div class="ms-row"><button class="btn primary" data-r="got">Got it</button><button class="btn" data-r="shaky">Shaky, keep it open</button><button class="btn" data-r="no">Not yet</button></div>`);
    $$('[data-r]', over).forEach((b) => { b.onclick = async () => {
      $$('[data-r]', over).forEach((x) => { x.disabled = true; });
      const r = b.dataset.r, T = C('topics'), un = M.unlocks(T, t.id);
      await patch('topics', t.id, M.finish(T.get(t.id) || t, r, answer, today()));
      if (r !== 'got') { if (r === 'no') learn(t, 0); else { close(); toast('Kept open. Your answer is saved as a flashcard.'); } return; }
      LS.set(key, ''); K.recordDone('topic', t.id, t.title, 0);
      const after = new Map(T); after.set(t.id, Object.assign({}, t, { status: 'learned' }));
      const stops = goalId() ? M.route(after, goalId()) : [], nx = M.nextStop(stops);
      frame(t, 0, `<div class="ms-win"><div class="star">✦</div><h2>${stops.length && !nx ? 'Destination reached' : 'Stop cleared'}</h2><p class="dim">Your answer comes back as a flashcard tomorrow.${un.length ? '<br>Unlocked: ' + esc(un.slice(0, 4).map((x) => x.title).join(', ')) : ''}</p><div class="ms-row">${nx ? `<button class="btn primary" id="msN">Next: ${esc(nx.title)}</button>` : ''}<button class="btn" id="msD">Done for now</button></div></div>`);
      if (nx) $('#msN').onclick = () => open(nx.id); $('#msD').onclick = close;
    }; });
  }
  window.LGMission = { open, close, setGoal };
  K.render();
})();
