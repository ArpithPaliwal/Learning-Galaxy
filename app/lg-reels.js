/* Learning Galaxy — Reels & Clips research lab, share-in from the phone, and the knowledge-graph course (UI).
 * Pure logic lives in lg-reels-core.js (window.LGReels). This file only draws and wires: it reaches the app through
 * window.LGCore and the Atlas through window.LGAtlas.api. */
(function () {
  'use strict';
  const K = window.LGCore, R = window.LGReels; if (!K || !R) return;
  const $ = (s, r = document) => r.querySelector(s), esc = K.esc;
  const AT = () => window.LGAtlas, api = () => (AT() && AT().api) || null;
  const TPL = 'reelInstructions', TAGS = 'courseTags', AUTO = 'reelAuto';
  const auto = () => K.LS.get(AUTO, true) !== false;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, ms = 2500) => { const t0 = Date.now(); for (;;) { const v = fn(); if (v) return v; if (Date.now() - t0 > ms) return null; await sleep(60); } };
  const tpl = () => { const v = K.LS.get(TPL, ''); return typeof v === 'string' && v.trim() ? v : R.DEFAULT_INSTRUCTIONS; };
  const canon = (u) => String(u || '').replace(/[?#].*$/, '').replace(/\/+$/, '').replace('//m.', '//www.').replace('/reels/', '/reel/').toLowerCase();

  const css = document.createElement('style');
  css.textContent = `
.rl label.l{display:block;font-size:12px;color:var(--fg-3,#8d95b5);margin:10px 0 4px;text-transform:uppercase;letter-spacing:.05em}
.rl textarea,.rl input[type=text],.rl select{width:100%}
.rl .rl-prev{margin:8px 0}.rl .rl-prev iframe{width:100%;height:520px;border:0;border-radius:10px;background:#000;display:block;margin-top:8px}
.rl details{margin:10px 0;border:1px solid var(--line,#2c3350);border-radius:10px;padding:8px 10px}.rl summary{cursor:pointer;font-weight:600}
.rl pre{white-space:pre-wrap;font-size:11.5px;color:var(--fg-3,#8d95b5);max-height:200px;overflow:auto}
.rl .rl-eng{display:grid;gap:6px;margin:10px 0}.rl .rl-eng label{display:flex;gap:8px;align-items:flex-start;font-size:13.5px;cursor:pointer}
.rl .rl-warn{font-size:12.5px;background:#3a2f12;border:1px solid #7a6020;color:#ffe3a0;border-radius:10px;padding:8px 10px;margin:8px 0}
.rl .rl-ok{font-size:12.5px;background:#10301f;border:1px solid #2a7a4a;color:#bff0d3;border-radius:10px;padding:8px 10px;margin:8px 0}
.rl .rl-box{border:1px solid var(--line,#2c3350);border-radius:12px;padding:10px 12px;margin:10px 0}
.rl .rl-box h4{margin:0 0 6px;font-size:13px;text-transform:uppercase;letter-spacing:.05em;color:var(--fg-3,#8d95b5)}
.rl ul{margin:4px 0 0 18px;padding:0}.rl li{margin:3px 0}
.rl .rl-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}@media(max-width:560px){.rl .rl-grid{grid-template-columns:1fr}}
.rl .rl-res{display:flex;gap:8px;align-items:flex-start;font-size:13px;margin:5px 0}.rl .rl-res a{word-break:break-all}
.rl .rl-tag{display:inline-block;padding:1px 8px;border-radius:999px;background:#26305a;color:#cfd8ff;font-size:12px;margin:0 4px 4px 0}
.lgc{position:fixed;inset:0;z-index:260;display:flex;flex-direction:column;background:#0d1224;color:#e8ecff;font:14px/1.45 var(--f-body,system-ui,sans-serif)}
.lgc-bar{display:flex;gap:8px;align-items:center;padding:10px 12px;padding-top:max(10px,env(safe-area-inset-top));border-bottom:1px solid #263055;background:#121936}
.lgc-bar h2{margin:0;font-size:17px;flex:1;min-width:0}.lgc-bar small{display:block;font-weight:400;font-size:12px;color:#9aa5d6}
.lgc-btn{height:38px;min-width:38px;padding:0 12px;border-radius:10px;border:1px solid #3a4375;background:#1a2147;color:#dfe6ff;font:inherit;cursor:pointer}
.lgc-btn:hover{border-color:#7c9cff}.lgc-x{background:#3a2230;border-color:#7a3b52;color:#ffd5de;font-size:18px;min-width:44px}
.lgc-chips{padding:8px 12px;border-bottom:1px solid #263055;display:grid;gap:6px;background:#0f1530}
.lgc-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}.lgc-row>b{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#8d95b5;min-width:64px}
.lgc-chip{border:1px solid #38427a;background:#171e42;color:#cdd6ff;border-radius:999px;padding:3px 10px;font:inherit;font-size:13px;cursor:pointer}
.lgc-chip small{opacity:.65;margin-left:4px}.lgc-chip.on{background:#4156c9;border-color:#8ea4ff;color:#fff}.lgc-chip.from{border-style:dashed}
.lgc-body{flex:1;min-height:0;overflow:auto;padding:10px 12px 40px}
.lgc-l{display:flex;gap:10px;align-items:flex-start;padding:10px;border:1px solid #263055;border-radius:12px;margin-bottom:8px;background:#121936}
.lgc-n{flex:none;width:34px;height:34px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:700;color:#0b1020}
.lgc-m{flex:1;min-width:0}.lgc-t{background:none;border:0;color:#fff;font:inherit;font-weight:600;font-size:15px;text-align:left;padding:0;cursor:pointer}.lgc-t:hover{text-decoration:underline}
.lgc-s{font-size:12.5px;color:#9aa5d6;margin-top:2px}.lgc-tg{margin-top:5px;display:flex;gap:5px;flex-wrap:wrap}.lgc-tg span{font-size:12px;color:#aab6ec;background:#1d2552;border-radius:999px;padding:1px 8px}
.lgc-tg span.from{background:#4a2f6b;color:#f0dcff}.lgc-tg span.lv{background:#1f4a47;color:#c9fff4}
.lgc-need{font-size:12px;color:#ffcf8a;margin-top:5px}.lgc-need i{font-style:normal;color:#8d95b5}
.lgc-d{flex:none}.lgc-d.done{background:#1c5a3b;border-color:#3dc787}
.lgc-empty{text-align:center;color:#9aa5d6;padding:40px 10px}
@media(max-width:600px){.lgc-row>b{min-width:100%}.lgc-bar .lgc-hide{display:none}}`;
  document.head.appendChild(css);

  /* ---------------------------------------------------------------- saving a reel (share sheet, Jarvis, button) */
  async function saveReel(s, opts = {}) {
    const ex = [...K.C('instagram').values()].find((x) => canon(x.url) === canon(s.url)); if (ex) return { id: ex.id, existing: true };
    const id = `ig-${K.slug(s.title)}-${K.rid()}`;
    await K.put('instagram', id, { title: s.title, url: s.url, kind: 'Other', notes: '', caption: s.caption || '', resources: [], source: 'instagram', shared: !!opts.shared, created: K.nowIso(), updated: K.nowIso() });
    return { id, existing: false };
  }
  const tax0 = () => (AT() && AT().tax) || window.LGKCore.taxonomy(null);
  /** Ask the AI (the user's own key) using the saved Reel + the editable instructions, validate the answer and store it on the Reel. */
  async function runResearch(id, over = {}) {
    const ig = K.C('instagram').get(id); if (!ig) return { ok: false, err: 'Reel not found.' };
    const reel = { ...ig, ...(over.fields || {}) }, instructions = (over.fields && over.fields.instructions) || ig.instructions || tpl();
    const msgs = R.researchMessages({ reel, instructions, taxonomy: tax0(), items: (AT() && AT().items) || [] }); let res;
    try {
      K.S.feat = 'Reel research';
      try { res = await K.S.sample(msgs, { modelTier: 'default', json: true, temperature: 0.2, maxTokens: 1800, cache: false }); } catch (e1) { K.S.feat = 'Reel research'; res = await K.S.sample(msgs, { modelTier: 'default', temperature: 0.2, maxTokens: 1800, cache: false }); }
    } catch (e) { return { ok: false, err: (e && (e.message || e.text)) || 'the AI did not answer' }; }
    const p = R.parseResearch(res && res.text, { taxonomy: tax0() });
    if (!p.ok) return { ok: false, problems: p.problems, text: String((res && res.text) || '').slice(0, 3000) };
    await K.patch('instagram', id, { result: { ...p.result, engine: 'app', _n: 1 }, resultEngine: 'app', resultAt: K.nowIso(), updated: K.nowIso() });
    return { ok: true, result: p.result };
  }
  /** The Reel's result in the app's own shape. A result written by Claude Code arrives with plain names ("AI", "next_steps"); this converts it once. */
  function normalizedResult(id) {
    const ig = K.C('instagram').get(id), r = ig && ig.result; if (!r) return null; if (r._n) return r;
    const p = R.parseResearch(r, { taxonomy: tax0() }); if (!p.ok) return null;
    return { ...p.result, engine: ig.resultEngine || r.engine || 'claude', _n: 1 };
  }
  /** Write the researched Reel into the Atlas (the same plan the "Add to knowledge base" button uses). Safe to call twice.
   *  If the result proposes a new category/subcategory it is created first (in your categories, synced like any edit of them). */
  async function addToKb(id, edits) {
    const a = api(); if (!a) return { ok: false, err: 'The Atlas is not ready yet.' };
    const ig = K.C('instagram').get(id), base = normalizedResult(id); if (!ig || !base) return { ok: false, err: 'Nothing researched yet.' };
    let r = { ...base, ...(edits || {}) }, created = {};
    if (!(AT().items || []).length && a.refresh) a.refresh(); // only when the list is empty and nothing of ours is pending
    if (r.createNew === false) r = { ...r, newCategory: null, newSub: null };
    else if (r.newCategory || r.newSub) {
      const t = R.applyNewTaxonomy(r, tax0());
      if (t.changed) {
        await K.put('meta', 'atlasTaxonomy', { cats: t.cats, v: 1 }); created = t.created;
        const want = t.subcategory || t.category, t0 = Date.now(); for (;;) { if (a.refresh) a.refresh(); if (AT().tax && AT().tax.node.has(want)) break; if (Date.now() - t0 > 3500) break; await sleep(120); }
      }
      r = { ...r, category: t.category, subcategory: t.subcategory, forceCategory: t.forceCategory };
    }
    const p = R.toAtlasPlan({ id, url: ig.url, title: ig.title }, { ...r, engine: r.engine }, AT().items || [], {});
    const flat = (it) => { const f = { ...it }; if (f.extra) { Object.assign(f, f.extra); delete f.extra; } return f; };
    for (const it of p.create) a.create(flat(it)); for (const x of p.patch) a.edit(x.id, { rels: x.rels });
    /* no refresh() here: Atlas writes are queued, a refresh now would reload the list before they land */
    const { createNew, ...keep } = r;
    await K.patch('instagram', id, { result: { ...keep, newCategory: null, newSub: null, _n: 1 }, kbId: p.id, kbAt: K.nowIso(), updated: K.nowIso() });
    const yt = p.links.some((l) => window.LGKCore.linkKind(l.url).kind === 'youtube'); let fetching = false;
    try { if (yt && window.LG && window.LG.GH && window.LG.GH.hasToken()) { window.LG.GH.runWorkflow('video-text.yml', {}); fetching = true; } } catch (e) { /* optional */ }
    return { ok: true, plan: p, fetching, created };
  }
  /** One paste does everything: save the Reel, research it, add it to the knowledge base, show what it did. */
  async function captureReel(p, text, opts = {}) {
    const s = R.shareToReel({ url: p.url, text, title: opts.title }); if (!s) return false;
    const r = await saveReel(s, { shared: !!opts.shared }); const ig0 = await waitFor(() => K.C('instagram').get(r.id)); if (!ig0) { K.toast('Could not save the Reel.'); return true; }
    K.S.sub = 'instagram'; K.LS.set('sub', 'instagram'); K.setTab('library'); K.render();
    if (r.existing && ig0.kbId) { K.toast('That Reel is already saved and in your knowledge base.'); openResearch(r.id); return true; }
    if (!auto()) { K.toast(r.existing ? 'That Reel is already saved.' : 'Reel saved. Press Research… when you are ready.'); setTimeout(() => openResearch(r.id), 500); return true; }
    K.toast('Reel saved. Researching it with ' + K.aiName() + '…');
    let o = ig0.result ? { ok: true } : await runResearch(r.id);
    if (!o.ok) {
      const gh = window.LG && window.LG.GH && window.LG.GH.hasToken();
      if (gh && /key|auth|401|403|provider|configured|allow/i.test(String(o.err || ''))) { await K.queueInstagramResearch(K.C('instagram').get(r.id)); K.toast('No AI key here, so Claude Code is researching it on GitHub. It appears on this Reel when done.'); return true; }
      K.toast('Saved. ' + (o.err ? 'Could not research it now: ' + String(o.err).replace(/[.\s]+$/, '') + '.' : 'The AI answer was not in the expected format.') + ' Open it to retry.'); setTimeout(() => openResearch(r.id), 500); return true;
    }
    const k = await addToKb(r.id); K.toast(k.ok ? 'Saved, researched and added to your knowledge base: ' + ((K.C('instagram').get(r.id).result || {}).title || ig0.title) + (k.created.sub ? ' · new subcategory “' + k.created.sub + '”' : '') + (k.created.cat ? ' · new category “' + k.created.cat + '”' : '') : 'Saved and researched. ' + k.err);
    setTimeout(() => openResearch(r.id), 500); return true;
  }
  /** A pasted YouTube video/playlist: one item under "Saved videos", then its description/transcript are fetched. */
  async function captureVideo(p) {
    const a = api(); if (!a) { K.toast('The Atlas is not ready yet — open the Atlas tab once and paste again.'); return true; }
    if (!(AT().items || []).length && a.refresh) a.refresh();
    let meta = {}; try { const j = await (await fetch('https://noembed.com/embed?url=' + encodeURIComponent(p.url))).json(); meta = { title: j.title, author: j.author_name }; } catch (e) { /* title is optional */ }
    const plan = R.toVideoPlan(p, meta, AT().items || []);
    if (plan.exists) { K.toast('Already in your knowledge base: ' + plan.existingTitle); K.setTab('atlas'); setTimeout(() => a.select(plan.id, true), 400); return true; }
    const flat = (it) => { const f = { ...it }; if (f.extra) { Object.assign(f, f.extra); delete f.extra; } return f; };
    for (const it of plan.create) a.create(flat(it));
    let more = ''; try { if (window.LG && window.LG.GH && window.LG.GH.hasToken()) { window.LG.GH.runWorkflow('video-text.yml', {}); more = ' Fetching its description now; the transcript follows tonight.'; } else more = ' Its transcript is added by the nightly run on your PC.'; } catch (e) { /* optional */ }
    K.toast('Saved to your knowledge base: ' + plan.title + '.' + more); K.setTab('atlas'); setTimeout(() => a.select(plan.id, true), 500); return true;
  }
  let busy = false;
  /** Entry point for everything: paste, share sheet, capture box, Jarvis. Returns true when it recognised an Instagram/YouTube link. */
  async function smartCapture(text, opts = {}) {
    const p = R.classifyPaste(text); if (!p) return false;
    if (busy) { K.toast('One moment, still finishing the last link.'); return true; }
    busy = true; try { return p.kind === 'instagram' ? await captureReel(p, text, opts) : await captureVideo(p); } catch (e) { K.toast('Something went wrong: ' + ((e && e.message) || e)); return true; } finally { busy = false; }
  }
  async function handleShare() {
    const q = new URLSearchParams(location.search); if (!(q.has('url') || q.has('text') || q.has('title'))) return;
    const text = [q.get('title'), q.get('text'), q.get('url')].filter(Boolean).join(' ');
    try { history.replaceState(null, '', location.pathname + location.hash); } catch (e) { /* ignore */ }
    if (!(await smartCapture(text, { shared: true, title: q.get('title') })) && !(window.LGSitesUI && await window.LGSitesUI.capture(text))) K.toast('That share did not contain a link I can save.');
  }
  /* paste anywhere (not inside a text box) */
  document.addEventListener('paste', (e) => {
    const t = e.target; if (t && t.closest && t.closest('input,textarea,select,[contenteditable=""],[contenteditable="true"]')) return;
    const txt = (e.clipboardData && e.clipboardData.getData('text')) || ''; if (!R.classifyPaste(txt)) { const W = window.LGSitesUI; if (W && W.intercept(txt)) e.preventDefault(); return; } e.preventDefault(); smartCapture(txt);
  });
  /* the visible paste button + the automatic switch, at the top of Reels & Clips */
  K.renderers.push(function reelsBar() {
    if (K.S.tab !== 'library' || K.S.sub !== 'instagram') return; const el = document.getElementById('libBody'); if (!el || el.querySelector('#rlBar')) return;
    const bar = document.createElement('div'); bar.id = 'rlBar'; bar.className = 'card rl'; bar.style.marginBottom = '14px';
    bar.innerHTML = `<div class="row" style="gap:10px;flex-wrap:wrap;align-items:center"><button class="btn primary" id="rlPaste">📋 Paste an Instagram or YouTube link</button><label style="display:flex;gap:8px;align-items:flex-start;font-size:13.5px;cursor:pointer;flex:1 1 240px"><input type="checkbox" id="rlAuto" ${auto() ? 'checked' : ''}><span>Do everything automatically: research it and add it to my knowledge base</span></label></div><div class="faint" style="font-size:12.5px;margin-top:6px">You can also just paste (Ctrl+V, or long-press → Paste) anywhere in Galaxy, or share a Reel to Galaxy from your phone.</div>`;
    el.prepend(bar);
    $('#rlAuto', bar).onchange = (e) => { K.LS.set(AUTO, !!e.target.checked); K.toast(e.target.checked ? 'Automatic: a pasted link is researched and added by itself.' : 'Manual: a pasted link is only saved; you press Research… and Add yourself.'); };
    $('#rlPaste', bar).onclick = async () => { let txt = ''; try { txt = await navigator.clipboard.readText(); } catch (e) { /* blocked */ } if (!R.classifyPaste(txt)) txt = window.prompt('Paste the Instagram or YouTube link here') || ''; if (!txt) return; if (!(await smartCapture(txt))) K.toast('That is not an Instagram or YouTube link.'); };
  });

  /* ---------------------------------------------------------------- research lab */
  function openResearch(id) {
    const ig = K.C('instagram').get(id); if (!ig) return K.toast('Reel not found.');
    const tax = () => (AT() && AT().tax) || window.LGKCore.taxonomy(null);
    const emb = window.LGKCore.linkKind(ig.url).embed;
    K.openModal(`<div class="rl"><h3>🔎 Research this Reel</h3>
      <div class="rl-prev"><button class="btn small" id="rlPlay">▶ Show the original Reel</button> <a href="${esc(ig.url)}" target="_blank" rel="noopener noreferrer">open on Instagram ↗</a><div id="rlEmb"></div></div>
      <div id="rlForm">
        <label class="l">Title</label><input class="inp" type="text" id="rlTitle" value="${esc(ig.title || '')}">
        <label class="l">What was said (paste the caption or transcript)</label><textarea class="inp" id="rlCap" rows="4" placeholder="The more of what the Reel actually says you paste, the better the result.">${esc(ig.caption || '')}</textarea>
        <label class="l">What I want from it</label><textarea class="inp" id="rlNotes" rows="2" placeholder="e.g. explain it simply and tell me what to learn first">${esc(ig.notes || '')}</textarea>
        <details ${ig.result ? '' : 'open'}><summary>Instructions — prefilled, edit anything</summary>
          <textarea class="inp" id="rlIns" rows="8">${esc(ig.instructions || tpl())}</textarea>
          <div class="row" style="margin-top:6px"><button class="btn small ghost" id="rlReset">Reset to the original</button><button class="btn small ghost" id="rlSave">Save as my default</button></div>
          <details><summary>The answer format (fixed, so it fits the knowledge base)</summary><pre>${esc(R.formatText(tax()))}</pre></details></details>
        <div class="rl-eng"><label><input type="radio" name="rlEng" value="app" checked><span><b>Now</b> — ${esc(K.aiName())}, using your AI key. Answers in seconds. Works from the caption/notes you gave; it cannot watch the Reel.</span></label>
          <label><input type="radio" name="rlEng" value="claude"><span><b>Claude Code</b> — queued on GitHub, can search the web and check sources. Takes a few minutes to hours; the result appears here.</span></label></div>
        <div class="row" style="justify-content:flex-end"><button class="btn ghost" data-close>Close</button><button class="btn" id="rlManual" title="Skip the AI and write the summary, category and everything yourself">✍ Fill it in myself</button><button class="btn primary" id="rlRun">Research</button></div></div>
      <div id="rlOut"></div></div>`, () => {
      const out = $('#rlOut'), form = $('#rlForm');
      $('#rlPlay').onclick = () => { if (!emb) { K.toast('No preview is available for this link.'); return; } $('#rlEmb').innerHTML = `<iframe src="${esc(emb)}" allow="encrypted-media; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`; $('#rlPlay').hidden = true; };
      $('#rlReset').onclick = () => { $('#rlIns').value = R.DEFAULT_INSTRUCTIONS; };
      $('#rlSave').onclick = () => { K.LS.set(TPL, $('#rlIns').value.trim()); K.toast('Saved as your default instructions.'); };
      const fields = () => ({ title: $('#rlTitle').value.trim(), caption: $('#rlCap').value.trim(), notes: $('#rlNotes').value.trim(), instructions: $('#rlIns').value.trim() });
      const manual = async () => { const f = fields(); await K.patch('instagram', id, { ...f, result: R.blankResult({ ...ig, ...f }, tax()), resultEngine: 'manual', resultAt: K.nowIso(), updated: K.nowIso() }); showResult(id, out, form); setTimeout(() => { try { out.scrollIntoView({ block: 'start' }); } catch (e) { /* ignore */ } }, 80); };
      $('#rlManual').onclick = manual; const hook = () => { const b = out.querySelector('[data-manual]'); if (b) b.onclick = manual; };
      $('#rlRun').onclick = async () => {
        const f = fields(), eng = (document.querySelector('input[name=rlEng]:checked') || {}).value || 'app', btn = $('#rlRun');
        await K.patch('instagram', id, { ...f, updated: K.nowIso() });
        if (eng === 'claude') { K.closeModal(); await K.queueInstagramResearch(K.C('instagram').get(id)); return; }
        btn.disabled = true; btn.textContent = 'Researching…'; out.innerHTML = '<p class="faint">Asking ' + esc(K.aiName()) + '…</p>';
        const o = await runResearch(id, { fields: f });
        if (o.ok) showResult(id, out, form);
        else if (o.err) { out.innerHTML = `<div class="rl-warn">Could not research: ${esc(o.err)}. Check ⚡ App → AI brain, choose Claude Code, or <button class="btn small" data-manual>✍ fill it in myself</button>.</div>`; hook(); }
        else out.innerHTML = `<div class="rl-warn">The AI did not answer in the expected format (${esc((o.problems || []).join(' '))}). Try again, pick a stronger model in ⚡ App → AI brain, or <button class="btn small" data-manual>✍ fill it in myself</button>.</div><details><summary>What it said</summary><pre>${esc(o.text || '')}</pre></details>`; hook();
        btn.disabled = false; btn.textContent = 'Research again';
      };
      if (ig.result) { showResult(id, out, form); setTimeout(() => { try { out.scrollIntoView({ block: 'start' }); } catch (e) { /* ignore */ } }, 80); }
    });
  }

  /* what came back: every part editable (summary, what it said, takeaways, steps, prerequisites, resources, category/subcategory incl. a proposed new one, level, hashtags), then "Add to knowledge base" */
  function showResult(id, out, form) {
    const ig = K.C('instagram').get(id), r0 = normalizedResult(id); if (!ig) return; if (form) form.querySelector('details') && (form.querySelector('details').open = false);
    if (!r0) { out.innerHTML = '<div class="rl-warn">This result could not be read. <button class="btn small" data-manual>✍ Fill it in myself</button></div>'; const b = out.querySelector('[data-manual]'); if (b) b.onclick = async () => { await K.patch('instagram', id, { result: R.blankResult(ig, tax0()), resultEngine: 'manual', updated: K.nowIso() }); showResult(id, out, form); }; return; }
    const tax = tax0(), L = window.LGKCore, join = (a) => (a || []).join('\n');
    const unlines = (t) => String(t || '').split('\n').map((x) => x.replace(/^[•\-*\s]+/, '').trim()).filter(Boolean).slice(0, 12);
    const resText = (a) => (a || []).map((x) => (x.label && x.label !== x.url ? x.label + ' | ' : '') + x.url).join('\n');
    const parseRes = (t, prev) => String(t || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.indexOf('|'), label = i >= 0 ? l.slice(0, i).trim() : '', url = (i >= 0 ? l.slice(i + 1) : l).trim(), old = (prev || []).find((x) => x.url === url); return L.isUrl(url) ? { label: label || url, url, why: old ? old.why : '' } : null; }).filter(Boolean).slice(0, 12);
    const st = { title: r0.title || ig.title || '', summary: r0.summary || '', said: join(r0.said), takeaways: join(r0.takeaways), next: join(r0.nextSteps), pre: join(r0.prerequisites), res: resText(r0.resources), category: r0.category, subcategory: r0.subcategory, level: r0.level || '', hashtags: (r0.hashtags || []).join(', '), createNew: true, newCat: r0.newCategory ? r0.newCategory.name : '', newSub: r0.newSub ? r0.newSub.name : '' };
    const kbItem = () => ((AT() && AT().items) || []).find((i) => i.id === R.safeId('k-reel-', id));
    const subsOf = (cid) => (tax.cats.find((c) => c.id === cid) || { subs: [] }).subs;
    const edits = () => { const nn = st.createNew; return { title: st.title.trim(), summary: st.summary.trim(), said: unlines(st.said), takeaways: unlines(st.takeaways), nextSteps: unlines(st.next), prerequisites: unlines(st.pre), resources: parseRes(st.res, r0.resources), category: st.category, subcategory: st.subcategory, level: st.level, hashtags: st.hashtags.split(/[\s,]+/).map(R.tagOf).filter((t) => t.length >= 2).slice(0, 8), newCategory: nn && r0.newCategory ? { ...r0.newCategory, name: st.newCat.trim() || r0.newCategory.name } : null, newSub: nn && r0.newSub ? { ...r0.newSub, name: st.newSub.trim() || r0.newSub.name } : null, createNew: nn }; };
    const plan = () => R.toAtlasPlan({ id, url: ig.url, title: ig.title }, { ...r0, ...edits() }, (AT() && AT().items) || [], {});
    const ta = (key, rows, ph) => `<textarea class="inp" data-f="${key}" rows="${rows}" placeholder="${esc(ph || '')}" ${kbItem() ? 'readonly' : ''}>${esc(st[key])}</textarea>`;
    const draw = () => {
      const added = kbItem(), p = plan(), eng = ig.resultEngine || r0.engine, propose = r0.newCategory || r0.newSub;
      out.innerHTML = `<hr style="border:0;border-top:1px solid var(--line,#2c3350);margin:14px 0">
        <h3 style="margin:0 0 6px">Result <span class="faint" style="font-size:12px;font-weight:400">— everything below is editable</span></h3>
        ${eng === 'claude' ? '<div class="rl-ok">Researched by Claude Code with web access. Reel claims and verified facts are separated in the notes.</div>' : eng === 'manual' ? '<div class="rl-ok">Written by you. Fill in what you know; nothing is invented.</div>' : '<div class="rl-warn">Researched by your AI from the caption/notes you gave — it did <b>not</b> watch the Reel. Check anything that looks off, and the links: they were not opened.</div>'}
        <div class="rl-box"><h4>Summary</h4>${ta('summary', 3, 'What is this about, and why does it matter?')}<div class="faint" style="font-size:12px;margin-top:6px">Confidence: ${esc(r0.confidence || 'low')}${r0.accessNote ? ' · ' + esc(r0.accessNote) : ''}</div></div>
        <div class="rl-box"><h4>What the Reel said <span class="faint">(one point per line)</span></h4>${ta('said', 4, 'Paste the caption or transcript lines the Reel actually says')}</div>
        <div class="rl-box"><h4>Key takeaways</h4>${ta('takeaways', 3, 'One per line')}<h4 style="margin-top:10px">Next steps</h4>${ta('next', 2, 'One per line')}<h4 style="margin-top:10px">Learn first <span class="faint">(links it after items with these names)</span></h4>${ta('pre', 2, 'e.g. Embeddings')}</div>
        <div class="rl-box"><h4>Resources <span class="faint">(Label | URL, one per line)</span></h4>${ta('res', 3, 'Paper | https://…')}</div>
        <div class="rl-box"><h4>Where it goes in your knowledge base</h4>
          <label class="l">Title</label><input class="inp" type="text" data-f="title" value="${esc(st.title)}" ${added ? 'readonly' : ''}>
          ${propose && !added ? `<div class="rl-ok" style="margin:10px 0"><label style="display:flex;gap:8px;align-items:flex-start;cursor:pointer"><input type="checkbox" id="rsNew" ${st.createNew ? 'checked' : ''}><span><b>✨ New ${r0.newCategory ? 'category' : 'subcategory'} suggested</b> — nothing in your knowledge base fits this well. Create it when you add this.</span></label>
            ${r0.newCategory ? `<label class="l">New category</label><input class="inp" type="text" data-f="newCat" value="${esc(st.newCat)}">` : ''}${r0.newSub ? `<label class="l">New subcategory${r0.newSub.under ? ' (under ' + esc(r0.newSub.under) + ')' : ''}</label><input class="inp" type="text" data-f="newSub" value="${esc(st.newSub)}">` : ''}
            <div class="faint" style="font-size:12px;margin-top:6px">It joins your categories (editable under Atlas → ⚙ Categories) and items with its keywords${((r0.newSub || r0.newCategory || {}).keywords || []).length ? ' (' + ((r0.newSub || r0.newCategory).keywords || []).map(esc).join(', ') + ')' : ''} will land there by themselves. Untick it to use the closest existing one below.</div></div>` : ''}
          <div class="rl-grid"><div><label class="l">${propose && st.createNew && !added ? 'Closest existing category' : 'Category'}</label><select class="inp" id="rsCat" ${added ? 'disabled' : ''}>${tax.cats.map((c) => `<option value="${esc(c.id)}" ${c.id === st.category ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>
          <div><label class="l">${propose && st.createNew && !added ? 'Closest existing subcategory' : 'Subcategory'}</label><select class="inp" id="rsSub" ${added ? 'disabled' : ''}><option value="">(general)</option>${subsOf(st.category).map((x) => `<option value="${esc(x.id)}" ${x.id === st.subcategory ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
          <div><label class="l">Level</label><select class="inp" id="rsLv" ${added ? 'disabled' : ''}><option value="">(auto)</option>${R.LEVELS.map((l) => `<option ${l === st.level ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          <div><label class="l">Hashtags</label><input class="inp" type="text" data-f="hashtags" value="${esc(st.hashtags)}" placeholder="rag, agents" ${added ? 'readonly' : ''}></div></div>
          <div style="margin-top:8px">${p.tags.map((t) => `<span class="rl-tag">#${esc(t)}</span>`).join('')}</div>
          ${p.matched.length ? `<div class="faint" style="font-size:12.5px;margin-top:6px">Will be linked as coming after: ${p.matched.map(esc).join(', ')} (so the course puts it in order).</div>` : '<div class="faint" style="font-size:12.5px;margin-top:6px">No existing item matched its prerequisites; you can link it in the Atlas later.</div>'}</div>
        <div class="row" style="justify-content:flex-end;flex-wrap:wrap">${added ? '<span class="rl-ok" style="margin:0;flex:1">✓ Already in your knowledge base. Edit it there from now on.</span><button class="btn" id="rsTiles">Show on tiles</button><button class="btn primary" id="rsOpen">Open in Atlas</button>' : '<button class="btn" id="rsSave">Save my edits</button><button class="btn primary" id="rsAdd">➕ Add to knowledge base</button>'}</div>`;
      out.querySelectorAll('[data-f]').forEach((e) => { e.oninput = () => { st[e.dataset.f] = e.value; }; });
      const sel = (q, fn) => { const e = out.querySelector(q); if (e) e.onchange = fn; };
      sel('#rsLv', (e) => { st.level = e.target.value; }); sel('#rsSub', (e) => { st.subcategory = e.target.value; });
      sel('#rsCat', (e) => { st.category = e.target.value; st.subcategory = ''; draw(); });
      sel('#rsNew', (e) => { st.createNew = e.target.checked; draw(); });
      const sv = out.querySelector('#rsSave'); if (sv) sv.onclick = async () => { const { createNew, ...e } = edits(); await K.patch('instagram', id, { result: { ...r0, ...e, newCategory: createNew ? r0.newCategory : null, newSub: createNew ? r0.newSub : null, _n: 1 }, updated: K.nowIso() }); K.toast('Your edits are saved on the Reel.'); };
      const add = out.querySelector('#rsAdd'); if (add) add.onclick = () => commit();
      const go = (fn) => { const pid = R.safeId('k-reel-', id); K.closeModal(); K.setTab('atlas'); setTimeout(() => fn(pid), 350); };
      const op = out.querySelector('#rsOpen'); if (op) op.onclick = () => go((pid) => api().select(pid, true));
      const ti = out.querySelector('#rsTiles'); if (ti) ti.onclick = () => go(() => api().openFull({ embed: false, about: st.title }));
    };
    async function commit() {
      const k = await addToKb(id, edits()); if (!k.ok) return K.toast(k.err);
      K.toast('Added to your knowledge base' + (k.created.cat ? ' · new category “' + k.created.cat + '”' : '') + (k.created.sub ? ' · new subcategory “' + k.created.sub + '”' : '') + (k.plan.matched.length ? ' · linked after ' + k.plan.matched.length + ' prerequisite(s)' : '') + (k.fetching ? " · fetching the videos' text" : '') + '.'); showResult(id, out, form);
    }
    draw();
  }

  /* ---------------------------------------------------------------- the course */
  let CV = null;
  function openCourse(opts = {}) {
    if (CV) { if (opts.tags) { CV.tags = opts.tags.map(R.tagOf); LS_set(); paint(); } return; }
    let saved = []; try { saved = K.LS.get(TAGS, []) || []; } catch (e) { /* ignore */ }
    CV = { tags: (opts.tags ? opts.tags.map(R.tagOf) : saved).filter(Boolean) };
    const ov = document.createElement('div'); ov.className = 'lgc'; ov.id = 'lgCourse'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-label', 'Course');
    ov.innerHTML = '<div class="lgc-bar"><h2>🎓 My course<small id="lgcSub"></small></h2><button class="lgc-btn lgc-hide" id="lgcCopy" title="Copy the course as a Markdown outline">Copy outline</button><button class="lgc-btn lgc-x" id="lgCourseX" aria-label="Close" title="Close">✕</button></div><div class="lgc-chips" id="lgcChips"></div><div class="lgc-body" id="lgcBody"></div>';
    document.body.append(ov); CV.ov = ov;
    $('#lgCourseX', ov).onclick = closeCourse; $('#lgcCopy', ov).onclick = () => { const c = current(); try { navigator.clipboard.writeText(R.courseMarkdown(c)); K.toast('Course outline copied.'); } catch (e) { K.toast('Could not copy.'); } };
    document.addEventListener('keydown', onKey, true); paint();
  }
  const onKey = (e) => { if (e.key === 'Escape' && CV) { e.stopPropagation(); closeCourse(); } };
  function closeCourse() { if (!CV) return; document.removeEventListener('keydown', onKey, true); CV.ov.remove(); CV = null; }
  const LS_set = () => { try { K.LS.set(TAGS, CV.tags); } catch (e) { /* ignore */ } };
  const current = () => R.buildCourse((AT() && AT().items) || [], { tags: CV ? CV.tags : [], taxonomy: AT() && AT().tax });
  let pt; function onGraph() { if (!CV) return; clearTimeout(pt); pt = setTimeout(paint, 150); }
  function paint() {
    if (!CV) return; const c = current(), ov = CV.ov, GL = { level: 'Level', topic: 'Topic', from: 'Where it came from', other: 'Other' };
    $('#lgcSub', ov).textContent = `${c.lessons.length}${c.lessons.length !== c.total ? ' of ' + c.total : ''} lessons · in learning order · rebuilt from your knowledge graph whenever it changes${c.cycles ? ' · ' + c.cycles + ' circular link(s) found' : ''}`;
    const rows = ['level', 'topic', 'from', 'other'].map((g) => { const ts = c.tags.filter((t) => t.group === g); return ts.length ? `<div class="lgc-row"><b>${GL[g]}</b>${ts.map((t) => `<button class="lgc-chip ${g === 'from' ? 'from' : ''} ${CV.tags.includes(t.tag) ? 'on' : ''}" data-t="${esc(t.tag)}">#${esc(t.tag)}<small>${t.count}</small></button>`).join('')}</div>` : ''; }).join('');
    $('#lgcChips', ov).innerHTML = rows + (CV.tags.length ? '<div class="lgc-row"><button class="lgc-chip" id="lgcClear">✕ Clear filters</button><span class="faint" style="font-size:12px">Several tags in one row = any of them; across rows = all of them.</span></div>' : '');
    ov.querySelectorAll('[data-t]').forEach((b) => b.onclick = () => { const t = b.dataset.t, i = CV.tags.indexOf(t); if (i < 0) CV.tags.push(t); else CV.tags.splice(i, 1); LS_set(); paint(); });
    const cl = $('#lgcClear', ov); if (cl) cl.onclick = () => { CV.tags = []; LS_set(); paint(); };
    const body = $('#lgcBody', ov), keepScroll = body.scrollTop;
    body.innerHTML = c.lessons.length ? c.lessons.map((l) => `<div class="lgc-l"><div class="lgc-n" style="background:${esc(l.color || '#9AA3C7')}">${l.step}</div><div class="lgc-m"><button class="lgc-t" data-open="${esc(l.id)}">${esc(l.title)}</button>
      <div class="lgc-s">${esc(l.cat)}${l.sub ? ' / ' + esc(l.sub) : ''}${l.hasVideo ? ' · 🎬 video' : ''}${l.notes ? ' · 📝 notes' : ''}${l.links ? ' · ' + l.links + ' link(s)' : ''}</div>
      <div class="lgc-tg"><span class="lv">#${esc(l.level)}</span>${l.from.map((t) => `<span class="from">#${esc(t)}</span>`).join('')}${l.tags.filter((t) => t !== l.level && !l.from.includes(t)).slice(0, 6).map((t) => `<span>#${esc(t)}</span>`).join('')}</div>
      ${l.needs.length ? `<div class="lgc-need"><i>learn first:</i> ${l.needs.map((n) => esc(n.title) + (n.inCourse ? '' : ' <i>(not in this filter)</i>')).join(' · ')}</div>` : ''}${l.cycle ? '<div class="lgc-need">⚠ part of a circular prerequisite</div>' : ''}</div>
      <button class="lgc-btn lgc-d ${l.status === 'done' ? 'done' : ''}" data-done="${esc(l.id)}" title="${l.status === 'done' ? 'Done — tap to undo' : 'Mark as done'}">${l.status === 'done' ? '✓' : '○'}</button></div>`).join('')
      : `<div class="lgc-empty">${c.total ? 'No lessons match these hashtags. Clear a filter.' : 'Nothing to learn yet. Add items to the Atlas, link them with “prerequisite for”, or add your Courses from the Atlas ⋯ menu.'}</div>`;
    body.scrollTop = keepScroll;
    body.querySelectorAll('[data-open]').forEach((b) => b.onclick = () => { const id = b.dataset.open; closeCourse(); K.setTab('atlas'); setTimeout(() => api() && api().select(id, true), 350); });
    body.querySelectorAll('[data-done]').forEach((b) => b.onclick = () => { const it = ((AT() && AT().items) || []).find((x) => x.id === b.dataset.done); if (!it || !api()) return; const done = it.meta.status === 'done'; api().edit(it.id, { meta: { ...it.meta, status: done ? 'active' : 'done', progress: done ? Math.min(it.meta.progress, 99) : 100 } }); paint(); });
  }

  window.LGReelsUI = { smartCapture, runResearch, addToKb, normalizedResult, interceptCapture: (text) => { const p = R.classifyPaste(text); if (!p || !p.pure) return window.LGSitesUI ? window.LGSitesUI.intercept(text) : false; smartCapture(text); return true; }, openResearch, openCourse, closeCourse, onGraph, saveReel, handleShare, course: (tags) => R.buildCourse((AT() && AT().items) || [], { tags: tags || [], taxonomy: AT() && AT().tax }) };
  setTimeout(() => { handleShare().catch((e) => K.toast('Could not open the shared Reel: ' + (e && e.message))); }, 1500);
})();
