/* Learning Galaxy — Study guide core (pure, shared with tests).
 * study-guide.json: items (videos, playlists, articles), udemy courses, topics {know, start, more[], udemy[]} and ready-made tracks. */
(function (root, make) { const api = make(); if (typeof module === 'object' && module.exports) module.exports = api; else root.LGGuideCore = api; })(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const own = (o, k) => (o && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : null);

  /** 'udemy.com', a company site or a pasted link → a clean Udemy host; '' when it is not a Udemy address. */
  function host(s) {
    const h = String(s || '').trim().toLowerCase().replace(/^https?:\/\//, '').split(/[/?#]/)[0];
    return h === 'udemy.com' ? 'www.udemy.com' : /^[a-z0-9-]+\.udemy\.com$/.test(h) ? h : '';
  }
  const udemyUrl = (slug, h) => `https://${host(h) || 'www.udemy.com'}/course/${slug}/`;

  /** The guide for the first id that has one. Atlas items carry the topic id as `k-topic-<id>`. */
  function entry(g, ...ids) {
    if (!g) return null;
    for (const id of ids) for (const k of [id, String(id || '').replace(/^k-topic-/, '')]) {
      const t = own(g.topics, k); if (!t) continue;
      const item = (r) => own(g.items, r);
      return { know: t.know, start: item(t.start), more: t.more.map(item).filter(Boolean), udemy: t.udemy.map((u) => own(g.udemy, u)).filter(Boolean) };
    }
    return null;
  }

  function length(i) { if (i.list) return 'playlist'; if (!i.min) return 'read'; const h = Math.floor(i.min / 60), m = i.min % 60; return h ? h + ' h' + (m ? ' ' + m + ' min' : '') : m + ' min'; }

  /** Links in the shape Mission uses, best first. `ext`: the owner blocks embedding, so open it on YouTube. */
  function links(g, ...ids) { const e = entry(g, ...ids); return e ? [e.start, ...e.more].filter(Boolean).map((i) => ({ url: i.url, label: `${i.title} · ${i.by} · ${length(i)}`, ext: !!i.ext })) : []; }

  /** A course document made from a track: one lesson per topic, in order. */
  function course(g, trackId, now) {
    const t = g.tracks.find((x) => x.id === trackId); if (!t) return null; let n = 0;
    const modules = t.modules.map((m, mi) => ({ id: 'm' + mi, t: m.t, goal: m.goal, videos: m.topics.map((id) => {
      const e = entry(g, id), s = e.start, v = (s.url.match(/[?&]v=([\w-]{11})/) || [])[1];
      return Object.assign({ key: 'v' + n++, q: s.title, title: s.title, url: s.url, channel: s.by, dur: length(s), min: s.min || 60, why: 'Know first: ' + e.know, topic: id, fixed: true, done: false }, v ? { id: v } : {});
    }) }));
    return { title: t.title, ask: t.title, level: 'self-paced', minutesPerDay: 45, summary: t.sum, project: t.project, status: 'ready', source: 'track', track: t.id, modules, created: now, touched: now };
  }
  return { host, udemyUrl, entry, length, links, course };
});
