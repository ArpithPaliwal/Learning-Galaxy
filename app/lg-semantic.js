/* Learning Galaxy — meaning search in the browser (window.LGSemantic). Free and on-device: a small embedding model runs in a worker
 * (lg-embed-worker.js); vectors are cached in IndexedDB by text hash so each note is embedded once. When the option is off, the model
 * is still loading, or anything fails, search falls back to words + concept expansion (lg-semantic-core.js) — it never blocks or breaks.
 * Used by: Atlas search, full-screen “Find a card”, the command bar (Ctrl+K), and Jarvis' search tools. */
(function () {
  'use strict';
  const SC = window.LGSemCore; if (!SC) return;
  const KEY = 'lg.semantic', subs = new Set();
  const S = { state: 'off', progress: 0, error: '', worker: null, seq: 0, wait: new Map(), mem: new Map(), db: null };
  const enabled = () => { try { const v = localStorage.getItem(KEY); return v == null ? true : v === 'true'; } catch (e) { return true; } };
  const emit = () => subs.forEach((f) => { try { f(status()); } catch (e) { /* listeners must not break search */ } });
  function status() { return { enabled: enabled(), state: enabled() ? S.state : 'off', progress: S.progress, error: S.error, ready: enabled() && S.state === 'ready' }; }
  function setEnabled(on) { try { localStorage.setItem(KEY, String(!!on)); } catch (e) { /* private mode */ } if (on) warm(); else { if (S.worker) { S.worker.terminate(); S.worker = null; } S.state = 'off'; S.wait.forEach((w) => w.rej(new Error('off'))); S.wait.clear(); } emit(); }
  function label() { const s = status(); return !s.enabled ? 'Meaning search: off' : s.state === 'ready' ? 'Meaning search: on' : s.state === 'loading' ? `Meaning search: loading ${s.progress ? Math.round(s.progress) + '%' : '…'}` : s.state === 'error' ? 'Meaning search: unavailable (words only)' : 'Meaning search: on'; }

  /* ---------- vector cache (IndexedDB) ---------- */
  function idb() { if (S.db) return S.db; S.db = new Promise((res) => { try { const r = indexedDB.open('lg-embed', 1); r.onupgradeneeded = () => r.result.createObjectStore('v'); r.onsuccess = () => res(r.result); r.onerror = () => res(null); } catch (e) { res(null); } }); return S.db; }
  async function cacheGet(keys) { const db = await idb(); if (!db) return keys.map(() => undefined); return new Promise((res) => { const out = new Array(keys.length); let n = 0; try { const st = db.transaction('v').objectStore('v'); keys.forEach((k, i) => { const r = st.get(k); r.onsuccess = () => { out[i] = r.result; if (++n === keys.length) res(out); }; r.onerror = () => { if (++n === keys.length) res(out); }; }); if (!keys.length) res(out); } catch (e) { res(out); } }); }
  async function cachePut(pairs) { const db = await idb(); if (!db || !pairs.length) return; try { const tx = db.transaction('v', 'readwrite'), st = tx.objectStore('v'); pairs.forEach(([k, v]) => st.put(v, k)); } catch (e) { /* quota: just skip caching */ } }

  /* ---------- worker ---------- */
  function worker() {
    if (S.worker) return S.worker;
    S.state = 'loading'; S.progress = 0; S.error = ''; emit();
    const files = {};
    try { S.worker = new Worker('lg-embed-worker.js', { type: 'module' }); } catch (e) { S.state = 'error'; S.error = 'This browser cannot run the model'; emit(); return null; }
    S.worker.onmessage = (ev) => { const m = ev.data || {};
      if (m.progress) { const p = m.progress; if (p.file && p.total) { files[p.file] = [p.loaded, p.total]; const v = Object.values(files); S.progress = 100 * v.reduce((a, x) => a + x[0], 0) / v.reduce((a, x) => a + x[1], 0); emit(); } return; }
      const w = S.wait.get(m.id); if (!w) return; S.wait.delete(m.id);
      if (m.error) { S.state = 'error'; S.error = m.error; emit(); w.rej(new Error(m.error)); } else { if (S.state !== 'ready') { S.state = 'ready'; S.progress = 100; emit(); } w.res(m.vecs); } };
    S.worker.onerror = (e) => { S.state = 'error'; S.error = (e && e.message) || 'worker failed'; S.wait.forEach((w) => w.rej(new Error(S.error))); S.wait.clear(); S.worker = null; emit(); };
    return S.worker;
  }
  function raw(texts) { const w = worker(); if (!w) return Promise.reject(new Error('no worker')); const id = ++S.seq; return new Promise((res, rej) => { S.wait.set(id, { res, rej }); w.postMessage({ id, texts }); }); }
  function warm() { if (!enabled() || S.state === 'ready' || S.state === 'loading' || S.state === 'error') return; raw([]).then(() => { S.state = 'ready'; emit(); }).catch(() => {}); }

  /** Vectors for texts (cached in memory + IndexedDB; only new texts go to the model). */
  async function embed(texts) {
    const keys = texts.map(SC.hashText), out = new Array(texts.length), miss = [];
    keys.forEach((k, i) => { if (S.mem.has(k)) out[i] = S.mem.get(k); });
    const need = keys.map((k, i) => (out[i] ? -1 : i)).filter((i) => i >= 0);
    if (need.length) { const got = await cacheGet(need.map((i) => keys[i])); need.forEach((i, j) => { if (got[j]) { out[i] = got[j]; S.mem.set(keys[i], got[j]); } else miss.push(i); }); }
    if (miss.length) { const vecs = await raw(miss.map((i) => texts[i])); const put = []; miss.forEach((i, j) => { out[i] = vecs[j]; S.mem.set(keys[i], vecs[j]); put.push([keys[i], vecs[j]]); }); cachePut(put); }
    return out;
  }
  const timeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

  /** Rank docs [{id,text}] by meaning + words. Never throws; without the model it returns the words+concepts ranking (mode:'words').
   *  opts.wait: ms to wait for the model (default 6000; the first ever load can take longer on a slow phone, later loads are instant). */
  async function search(query, docs, opts = {}) {
    const q = String(query || '').trim(); if (!q || !docs.length) return { mode: 'words', results: [] };
    if (enabled() && S.state !== 'error') {
      try { const vecs = await timeout(embed([q, ...docs.map((d) => d.text)]), opts.wait == null ? 6000 : opts.wait);
        const D = docs.map((d, i) => ({ ...d, vec: vecs[i + 1] })); return { mode: 'meaning', results: SC.rank(q, D, { qVec: vecs[0], limit: opts.limit || 20 }) }; }
      catch (e) { /* fall through to words */ }
    }
    return { mode: 'words', results: SC.rank(q, docs, { limit: opts.limit || 20 }) };
  }
  /** Pre-embed docs in the background (e.g. when the Atlas opens) so later searches are instant. */
  function prime(docs) { if (!enabled() || S.state === 'error' || !docs.length) return; const run = () => embed(docs.map((d) => d.text)).catch(() => {}); (window.requestIdleCallback || setTimeout)(run, 1500); }

  window.LGSemantic = { status, enabled, setEnabled, label, warm, search, prime, embed, onChange: (f) => { subs.add(f); return () => subs.delete(f); }, core: SC };
})();
