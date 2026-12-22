/* Learning Galaxy — Mission core (pure, shared with tests).
 * A mission is one destination topic; its route is every prerequisite, in learning order, ending at the destination. */
(function (root, make) { const api = make(); if (typeof module === 'object' && module.exports) module.exports = api; else root.LGMissionCore = api; })(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const lvl = (t) => Math.max(0, Math.min(5, Number(t.level ?? 1) || 0));
  const usable = (t) => !!t && !t.hidden && t.status !== 'suggested';
  const done = (t) => !!t && t.status === 'learned';
  const addDays = (s, n) => new Date(Date.parse(s + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

  /** Ordered route to `goal`: prerequisites always first, easier levels first among equals. Safe with cycles and missing ids. */
  function route(topics, goal) {
    const g = topics.get(goal); if (!g || g.hidden) return [];
    const need = new Set(), stack = [goal];
    while (stack.length) { const id = stack.pop(); if (need.has(id)) continue; need.add(id); for (const p of topics.get(id).prereqs || []) if (usable(topics.get(p))) stack.push(p); }
    const out = [], placed = new Set(), left = new Set(need);
    const cmp = (a, b) => (a === goal) - (b === goal) || lvl(topics.get(a)) - lvl(topics.get(b)) || (a < b ? -1 : 1);
    while (left.size) {
      const free = [...left].filter((id) => (topics.get(id).prereqs || []).every((p) => !left.has(p) || p === id)).sort(cmp);
      const id = free[0] || [...left].sort(cmp)[0]; // a cycle: take the easiest and carry on
      out.push(id); placed.add(id); left.delete(id);
    }
    return out.map((id) => topics.get(id));
  }

  /** The stop to work on now: one already started, else the first not learned. */
  function nextStop(stops) { const open = stops.filter((t) => !done(t)); const known = new Set(open.map((t) => t.id)); const free = open.filter((t) => !(t.prereqs || []).some((p) => p !== t.id && known.has(p))); return free.find((t) => t.status === 'learning') || free[0] || open[0] || null; }

  /** Topics that become available once `id` is learned. */
  function unlocks(topics, id) { return [...topics.values()].filter((t) => usable(t) && !done(t) && t.id !== id && (t.prereqs || []).includes(id) && t.prereqs.every((p) => p === id || !usable(topics.get(p)) || done(topics.get(p)))); }

  /** Good destinations: hands-on ones first, with a route long enough to matter and short enough to finish. */
  function suggest(topics, n = 4) {
    return [...topics.values()].filter((t) => usable(t) && !done(t)).map((t) => { const left = route(topics, t.id).filter((x) => !done(x)).length; return { t, left, s: (/^project|\bbuild\b/i.test(t.title) ? 6 : 0) + (left >= 4 && left <= 20 ? 10 : 0) + lvl(t) / 5 }; })
      .sort((a, b) => b.s - a.s || a.left - b.left || (a.t.id < b.t.id ? -1 : 1)).slice(0, n);
  }

  /** Playable embed address for a YouTube video or playlist, else ''. */
  function embed(url) {
    let u; try { u = new URL(url); } catch (e) { return ''; }
    if (!/(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be)$/.test(u.hostname)) return '';
    const base = 'https://www.youtube-nocookie.com/embed/', list = u.searchParams.get('list');
    const id = u.hostname.endsWith('youtu.be') ? u.pathname.slice(1) : u.searchParams.get('v') || (u.pathname.match(/^\/(?:embed|shorts|live)\/([^/]+)/) || [])[1];
    if (/^[\w-]{11}$/.test(id || '')) return base + id + '?rel=0';
    return /^[\w-]{10,}$/.test(list || '') ? base + 'videoseries?list=' + list + '&rel=0' : '';
  }

  /** Lesson material for a topic: `first` (the study guide's picks), then its own resources + links on the Atlas items that point at it. Playable first, no repeats. */
  function lessons(topic, atlas, first = []) {
    const seen = new Set(), all = [];
    const add = (l) => { const url = String((l && l.url) || ''); if (!/^https?:\/\//.test(url) || seen.has(url)) return; seen.add(url); all.push({ url, label: String(l.label || url), embed: l.ext ? '' : embed(url) }); };
    first.forEach(add);
    for (const i of atlas) if (i.topicRef === topic.id) (i.links || []).forEach(add);
    (topic.resources || []).forEach(add);
    return [...all.filter((l) => l.embed), ...all.filter((l) => !l.embed)];
  }

  /** Topic patch after a recall. 'got' = learned and scheduled; 'shaky' / 'no' = stays the current stop. The answer becomes a flashcard. */
  function finish(topic, rating, answer, day) {
    const got = rating === 'got', a = String(answer || '').trim().slice(0, 1500), q = 'Explain from memory: ' + topic.title;
    const p = { status: got ? 'learned' : 'learning', log: [...(topic.log || []).slice(-79), { d: day, a: 'mission-' + rating }] };
    if (!topic.started) p.started = day;
    if (got) { p.mode = null; p.srs = Object.assign({ interval: 1, ease: 2.3 }, topic.srs || {}, { due: addDays(day, 1), last: day }); }
    else if (topic.status !== 'learning') p.mode = 'h';
    if (a && rating !== 'no') p.cards = [...(topic.cards || []).filter((c) => c.q !== q).slice(-39), { q, a }];
    return p;
  }

  /** Stops passed in the last 14 days → weeks left. null until there are 2, so it never guesses. */
  function eta(stops, day) {
    const from = addDays(day, -13), left = stops.filter((t) => !done(t)).length;
    const n = stops.filter((t) => done(t) && (t.log || []).some((l) => l.a === 'mission-got' && l.d >= from)).length;
    return n < 2 || !left ? null : { perWeek: n / 2, weeks: Math.ceil(left / (n / 2)) };
  }
  return { route, nextStop, unlocks, suggest, embed, lessons, finish, eta, done };
});
