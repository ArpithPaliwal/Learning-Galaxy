/* Learning Galaxy — meaning search, pure part (no DOM, no network). Browser: window.LGSemCore · Node: module.exports.
 * Ranking blends two signals so results are good with or without the on-device model:
 *   - sem: cosine similarity of sentence embeddings (all-MiniLM-L6-v2, runs free in the browser; see lg-semantic.js)
 *   - lex: word matches, after expanding everyday phrasing into the concepts it usually means (CONCEPTS below)
 * The concept expansion is also what headless agents (scripts/galaxy-tools.mjs) use, since they have no model. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(); else root.LGSemCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const MODEL = 'Xenova/all-MiniLM-L6-v2', DIM = 384;
  // Measured on paraphrase queries: related ≈ 0.20–0.60, unrelated < 0.12.
  const SEM_MIN = 0.2, SEM_STRONG = 0.35;

  /** Everyday words → the concepts they usually mean. Each entry: [trigger regex, expansion terms]. Kept small and high-precision. */
  const CONCEPTS = [
    [/\b(focus|pay attention|attend|which words? (matter|to look at)|look at (other|each) words?)\b/i, ['attention', 'self-attention', 'transformer']],
    [/\b(one (word|step|token) at a time|sequential(ly)?|remember (the )?(past|earlier|long)|long context|forget(s|ting)?)\b/i, ['recurrent', 'rnn', 'lstm', 'context window']],
    [/\b(my (own )?(docs?|documents?|pdfs?|notes|files)|answer from (my|our)|chat with (my|a) (docs?|pdfs?)|ground(ed|ing)?|look ?up (facts|documents))\b/i, ['rag', 'retrieval', 'embeddings', 'vector']],
    [/\b(smaller|shrink|compress|fit (on|in) (my )?(laptop|phone|gpu|memory)|less memory|cheaper to run|run locally)\b/i, ['quantization', 'distillation', 'pruning', 'inference']],
    [/\b(too much traffic|millions of users|many users|scale (up|out)?|handle (more )?load|one server|high traffic)\b/i, ['scalability', 'load balancing', 'caching', 'sharding', 'system design']],
    [/\b(slow database|database (again|repeatedly)|hot data|avoid (hitting|calling)|speed up reads)\b/i, ['caching', 'redis', 'cache']],
    [/\b(too big for one (machine|server|database)|split (the )?(data|table|database)|partition)\b/i, ['sharding', 'partitioning', 'consistent hashing']],
    [/\b(sorted (list|array)|find .* quickly|halv(e|ing))\b/i, ['binary search']],
    [/\b(smaller (sub)?problems|remember(ing)? answers|overlapping|memo(ize|isation|ization))\b/i, ['dynamic programming', 'memoization']],
    [/\b(learn(s)? from (its |their )?mistakes|how (neural )?(nets|networks) learn|update the weights|training loop)\b/i, ['backpropagation', 'gradient descent', 'loss']],
    [/\b(adapt|customi[sz]e|teach|specialize) (a |the )?(big |large |pretrained )?(model|llm)\b|\bcheaply (adapt|train)\b/i, ['fine-tuning', 'lora', 'adapters']],
    [/\b(fine[- ]?tun\w*|post[- ]?training|peft)\b/i, ['fine-tuning', 'lora', 'low-rank', 'adapters', 'instruction', 'rlhf', 'dpo', 'pretrained']],
    [/\b(text (in)?to numbers|meaning as numbers|similar (meaning|sentences)|semantic)\b/i, ['embeddings', 'vectors', 'cosine similarity']],
    [/\b(model (uses|calls) tools|takes actions|autonomous|does tasks (by itself|for me)|agentic)\b/i, ['agents', 'tool use', 'function calling']],
    [/\b(write better prompts|ask the model|instructions? to (the )?(model|ai)|few examples)\b/i, ['prompt engineering', 'few-shot']],
    [/\b(images?|pictures?|photos?|see(ing)?|vision)\b/i, ['computer vision', 'cnn', 'multimodal']],
    [/\b(generate (images|pictures)|image generation|text to image)\b/i, ['diffusion', 'stable diffusion']],
    [/\b(made[- ]up|hallucinat\w*|wrong facts|confidently wrong)\b/i, ['hallucination', 'grounding', 'rag', 'evals']],
    [/\b(test (the|my) (model|llm)|measure (quality|accuracy)|how good is)\b/i, ['evals', 'evaluation', 'benchmark']],
    [/\b(deploy|ship|serve|production|put (it )?online)\b/i, ['deployment', 'inference', 'mlops', 'serving']],
    [/\b(interview|leetcode|coding round|dsa round)\b/i, ['dsa', 'algorithms', 'data structures', 'interview']],
    [/\b(queue of (jobs|messages)|background jobs|decouple services)\b/i, ['message queue', 'kafka', 'event-driven']],
    [/\b(limit (requests|calls)|too many requests|throttl\w*)\b/i, ['rate limiting']],
    [/\b(shortest path|connections between|network of nodes)\b/i, ['graph', 'bfs', 'dfs', 'dijkstra']],
    [/\b(matrix|matrices|vectors? math|dot products?)\b/i, ['linear algebra']],
    [/\b(chance|likelihood|uncertainty|randomness)\b/i, ['probability', 'statistics', 'bayes']],
  ];
  /** Concept terms implied by a query (deduplicated, in order). */
  function expand(q) { const out = []; for (const [re, terms] of CONCEPTS) if (re.test(q)) for (const t of terms) if (!out.includes(t)) out.push(t); return out.slice(0, 10); }

  const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const STOP = new Set('a an the and or of to in on for with my me i is are be how do does what which why when where can make get from that this it its at by as into about want need some any'.split(' '));
  const words = (s) => norm(s).split(' ').filter((w) => w.length > 1 && !STOP.has(w));
  /** Word-overlap score in [0,1] for a document text against the query AND its concept expansion. */
  function lexScore(query, text, exp) {
    const t = ' ' + norm(text) + ' '; const qw = words(query); let s = 0;
    if (qw.length) s = qw.filter((w) => t.includes(' ' + w) ).length / qw.length;
    const e = exp || expand(query); if (e.length) { const hit = e.filter((c) => t.includes(' ' + norm(c) + ' ') || t.includes(' ' + norm(c))).length; if (hit) s = Math.max(s, Math.min(1, 0.45 + 0.2 * hit)); }
    if (norm(query).length > 3 && t.includes(' ' + norm(query) + ' ')) s = 1;
    return s;
  }
  function cosine(a, b) { let s = 0, na = 0, nb = 0; const n = Math.min(a.length, b.length); for (let i = 0; i < n; i++) { s += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; } return na && nb ? s / Math.sqrt(na * nb) : 0; }
  /** Text that represents an Atlas item for embedding (bounded). */
  function itemText(it) { const m = it.meta || {}; return [it.title, (m.tags || []).join(' '), String(it.notes || '').slice(0, 600), (it.links || []).map((l) => l.label).filter(Boolean).join('; ').slice(0, 200), (it.links || []).map((l) => [l.desc, String(l.text || '').slice(0, 300)].filter(Boolean).join(' ')).filter(Boolean).join('. ').slice(0, 700)].filter(Boolean).join('. '); }
  /** Stable short hash (FNV-1a) used as the vector cache key. */
  function hashText(s) { let h = 0x811c9dc5; s = MODEL + '|' + s; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(36) + s.length.toString(36); }

  /** Rank docs [{id,text,vec?}] for a query. qVec optional (no model → words + concepts only). Returns [{id,score,sem,lex,why}] best first. */
  function rank(query, docs, { qVec = null, limit = 20, minSem = SEM_MIN } = {}) {
    const exp = expand(query); const out = [];
    for (const d of docs) {
      const lex = lexScore(query, d.text, exp); const sem = qVec && d.vec ? cosine(qVec, d.vec) : 0;
      const semOk = sem >= minSem; if (!semOk && lex <= 0) continue;
      const semN = semOk ? Math.min(1, (sem - minSem) / (0.6 - minSem) * 0.8 + 0.2) : 0;
      const score = qVec ? 0.62 * semN + 0.38 * lex : lex;
      if (score <= 0.05) continue;
      out.push({ id: d.id, score: +score.toFixed(4), sem: +sem.toFixed(3), lex: +lex.toFixed(3), why: semOk && lex > 0 ? 'both' : semOk ? 'meaning' : 'words' });
    }
    return out.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1)).slice(0, limit);
  }
  return { MODEL, DIM, SEM_MIN, SEM_STRONG, CONCEPTS, expand, lexScore, cosine, itemText, hashText, rank, words };
});
