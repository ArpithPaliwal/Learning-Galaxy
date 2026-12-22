// Static checks (the "typecheck" of this no-build app):
// - every inline <script> in app/index.html and every app/*.js file parses
// - index.html loads the runtime before the main script, and has no external scripts outside the allow-list
// - element ids used by lg-app.js's mount point exist
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import { validateFeed } from './validate-feed.mjs';

let failed = 0;
const fail = (m) => { console.error('✕ ' + m); failed++; };
const ok = (m) => console.log('✓ ' + m);

const html = readFileSync('app/index.html', 'utf8');
const scripts = [...html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/g)];
let inline = 0;
for (const [, attrs = '', body] of scripts) {
  if (/\bsrc=/.test(attrs)) continue;
  inline++;
  try { new vm.Script(body, { filename: 'index.html<inline ' + inline + '>' }); } catch (e) { fail('index.html inline script ' + inline + ': ' + e.message); }
}
ok(`index.html: ${inline} inline script(s) parse`);

for (const f of readdirSync('app').filter((f) => f.endsWith('.js'))) {
  try { new vm.Script(readFileSync('app/' + f, 'utf8'), { filename: f }); ok(f + ' parses'); } catch (e) { fail(f + ': ' + e.message); }
}

const order = ['config.js', 'lg-store.js', 'lg-runtime.js'].map((s) => html.indexOf(`src="${s}"`));
// the main app script is the largest inline one (small inline scripts in <head>, like the theme setter, are fine)
const inl = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].sort((x, y) => y[1].length - x[1].length)[0];
const main = inl ? inl.index : -1;
if (order.some((i) => i < 0)) fail('index.html must load config.js, lg-store.js and lg-runtime.js');
else if (!(order[0] < order[1] && order[1] < order[2] && (main < 0 || order[2] < main))) fail('runtime scripts must load in order before the main inline script');
else ok('runtime scripts load before the app');

for (const [, src] of html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)) {
  if (/^https?:/.test(src) && !/^https:\/\/(cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net|unpkg\.com)\//.test(src)) fail('external script not allowed: ' + src);
}
if (!html.includes('class="top"') || !html.includes('class="right"')) fail('top bar (.top .right) is missing: the ⚡ App button mounts there');
if (!html.includes("case 'build_feature'")) fail("Jarvis lost the build_feature action");
JSON.parse(readFileSync('app/manifest.webmanifest', 'utf8')); ok('manifest is valid JSON');
if (!(html.indexOf('rel="manifest"') > 0 && html.indexOf('rel="manifest"') < html.indexOf('</head>'))) fail('<link rel="manifest"> must be inside <head> (Chrome ignores it in <body>, so the app cannot be installed)'); else ok('manifest link is in <head>');
// installability: browsers refuse a manifest sent as octet-stream (we also send nosniff)
{
  const toml = readFileSync('netlify.toml', 'utf8');
  const block = toml.slice(toml.indexOf('for = "/manifest.webmanifest"'));
  if (!toml.includes('for = "/manifest.webmanifest"') || !block.includes('Content-Type = "application/manifest+json"')) fail('netlify.toml must serve manifest.webmanifest as application/manifest+json');
  else ok('manifest content type set for install');
}

// courses are written by Claude Code through GitHub in the installed app: the in-app AI key must never draft them
{ const n = (html.match(/draftCourse\(/g) || []).length; if (!html.includes('requestClaudeCourse(id, ask, level, perDay)') || n !== 2) fail('createCourse must route the installed app to requestClaudeCourse; draftCourse is only for the claude.ai edition (expected 2 mentions, found ' + n + ')'); else ok('courses are requested from Claude through GitHub'); }

// Jarvis reply style (length + tone) must reach the prompt and be changeable by Jarvis itself
{ const ok2 = html.includes('${styleLine()}') && html.includes("case 'reply_style'") && html.includes('id="jStyle"'); if (!ok2) fail('Jarvis reply style: styleLine() in the prompt, the reply_style action and the Aa button are all required'); else ok('Jarvis reply style is wired'); }

// the Brain: 3D graph + Kanban + editor must stay wired to the app
{ const ok3 = html.includes('src="lg-brain.js"') && html.includes('window.LGCore = {') && html.includes('id="brainHost"') && html.includes('id="tHV"') && html.includes('window.LGBrain.open(id)');
  const seedOk = (() => { try { const d = JSON.parse(readFileSync('app/brain-seed.json', 'utf8')); const ids = new Set(Object.keys(d.topics)); const bad = Object.values(d.topics).flatMap(t => [...(t.prereqs||[]), ...(t.related||[])]).filter(x => !ids.has(x)); return Object.keys(d.categories).length > 5 && ids.size > 50 && !bad.length && [...ids].every(i => /^[A-Za-z0-9_.~:@+-]{1,200}$/.test(i)); } catch (e) { return false; } })();
  if (!ok3) fail('Brain: lg-brain.js, window.LGCore, #brainHost, #tHV and openTopic → LGBrain must be wired'); else if (!seedOk) fail('brain-seed.json invalid (ids, links or size)'); else ok('Brain is wired and the curriculum seed is valid'); }
// Jarvis → Hermes bridge must stay wired
{ const okH = html.includes("'hermes'];") && html.includes('id="jHermes"') && html.includes("case 'hermes':") && html.includes('function hermesQueue') && html.includes("case 'move_topic':");
  if (!okH) fail('Hermes bridge: COLS hermes, #jHermes, hermesQueue and the hermes/move_topic actions must be wired'); else ok('Jarvis → Hermes bridge and Brain actions are wired'); }
{ const fe = validateFeed(JSON.parse(readFileSync('app/feed/latest.json', 'utf8'))); if (fe.length) fail('feed: ' + fe.join('; ')); else ok('daily feed is valid'); }

// Curated AI-learning videos/playlists must be visible in Library and use real YouTube IDs/links.
{ const picks = JSON.parse(readFileSync('app/ai-video-picks.json', 'utf8'));
  const idsOk = Array.isArray(picks.videos) && picks.videos.length >= 8 && picks.videos.every(v => /^[A-Za-z0-9_-]{11}$/.test(v.id) && v.url === `https://www.youtube.com/watch?v=${v.id}`);
  const listsOk = Array.isArray(picks.playlists) && picks.playlists.length >= 6 && picks.playlists.every(p => /^https:\/\/www\.youtube\.com\/playlist\?list=[A-Za-z0-9_-]+$/.test(p.url));
  const uiOk = html.includes('data-sub="videos"') && html.includes("s === 'videos'") && html.includes('ai-video-picks.json') && html.includes('img.youtube.com/vi/');
  if (!idsOk || !listsOk || !uiOk) fail('AI video recommendations: curated video/playlist data and the Library > Videos renderer are required'); else ok(`AI video recommendations: ${picks.videos.length} videos and ${picks.playlists.length} playlists are wired`); }

// Krishna needs sprite-sheet walking, a clearly reversible hide control, and editable daily reminders.
{ const pets = readFileSync('app/lg-pets.js', 'utf8');
  const petOk = pets.includes('running-right') && pets.includes('running-left') && pets.includes('petWalkEnabled') && pets.includes('Bring Krishna back');
  const remOk = html.includes('checkDailyReminders') && html.includes('Naam Jaap') && html.includes('Reminder time');
  if (!petOk || !remOk) fail('Krishna walking/recall and configurable Naam Jaap daily reminders are required'); else ok('Krishna walking/recall and daily reminders are wired'); }

// Manual resource buckets and Instagram capture/research remain separate synced workflows.
{ const cols = html.match(/const COLS = \[([^\]]+)\]/)?.[1] || '';
  const separate = cols.includes("'buckets'") && cols.includes("'instagram'") && html.includes("s === 'buckets'") && html.includes("s === 'instagram'") && html.includes("s === 'ig-research'");
  const ig = html.includes('data-ig-research') && html.includes("source:'instagram'") && html.includes('instagramResearchNote') && html.includes('caption or transcript');
  const bucket = html.includes('data-bucket-add') && html.includes('data-bucket-kind') && html.includes('data-bucket-resources');
  const daily = readFileSync('jobs/daily.md', 'utf8');
  const job = daily.includes('For `source: "instagram"`') && daily.includes('aiKindReason') && daily.includes('Leave the user\'s `kind` untouched');
  if (!separate || !ig || !bucket || !job) fail('Manual buckets and Instagram links/research need separate collections, classifications, resource links, and research context');
  else ok('Manual resource buckets and Instagram capture/research are separate and wired'); }

// Atlas (knowledge system): its own synced collection, tab, view, scripts, precache and build entries must stay wired.
{ const cols = html.match(/const COLS = \[([^\]]+)\]/)?.[1] || '';
  const sw = readFileSync('app/sw.js', 'utf8'), bld = readFileSync('scripts/build.mjs', 'utf8');
  const wired = cols.includes("'knowledge'") && html.includes('data-tab="atlas"') && html.includes('id="v-atlas"') && html.includes('id="knHost"')
    && html.indexOf('src="lg-knowledge-core.js"') > 0 && html.indexOf('src="lg-knowledge-core.js"') < html.indexOf('src="lg-knowledge.js"')
    && sw.includes('/lg-knowledge-core.js') && sw.includes('/lg-knowledge.js') && bld.includes('lg-knowledge-core.js') && bld.includes('lg-knowledge.js')
    && html.includes("'atlas'].includes(S.tab)");
  { const ag = html.indexOf('src="lg-agent-core.js"') > 0 && html.indexOf('src="lg-agent-core.js"') < html.indexOf('src="lg-agent.js"') && html.includes('window.LGHost') && sw.includes('/lg-agent-core.js') && sw.includes('/lg-agent.js') && bld.includes('lg-agent-core.js') && bld.includes('lg-agent.js');
    for (const f of ['lg-semantic-core.js', 'lg-semantic.js', 'lg-embed-worker.js', 'lg-close.js', 'lg-reels-core.js', 'lg-reels.js', 'lg-sites-core.js', 'lg-sites.js', 'lg-guide-core.js', 'lg-guide.js', 'lg-mission-core.js', 'lg-mission.js']) if (!sw.includes('/' + f) || !bld.includes(f) || (f !== 'lg-embed-worker.js' && !html.includes('src="' + f + '"'))) fail(f + ' must be in index.html (except the worker), sw.js and build.mjs');
    if (html.indexOf('src="lg-knowledge-core.js"') > html.indexOf('src="lg-reels-core.js"')) fail('lg-knowledge-core.js must load before lg-reels-core.js');
    { const man = readFileSync('app/manifest.webmanifest', 'utf8'); if (!/"share_target"/.test(man) || !/"action"\s*:\s*"\/"/.test(man)) fail('manifest needs share_target so Reels can be shared into Galaxy'); else ok('Reels share target + course are wired'); }
    if (html.indexOf('src="lg-semantic-core.js"') > html.indexOf('src="lg-semantic.js"')) fail('lg-semantic-core.js must load before lg-semantic.js');
    if (!ag) fail('Agent: lg-agent-core.js + lg-agent.js (core first), window.LGHost, sw.js precache and build.mjs must all be wired'); else console.log('✓ Agent tools are wired'); }
  if (!wired) fail('Atlas: the knowledge collection, #v-atlas/#knHost, both lg-knowledge scripts (core first), the Atlas tab, sw.js precache and build.mjs must all be wired');
  else ok('Atlas (knowledge system) is wired'); }
// The Notion connector is server-side only (GitHub Actions): no Notion credential or API host may appear in client code or the repo config.
{ const client = ['app/lg-knowledge.js', 'app/lg-knowledge-core.js', 'app/index.html', 'app/config.js', 'app/lg-app.js', 'app/lg-runtime.js'].map((f) => readFileSync(f, 'utf8')).join('\n');
  const leaks = /secret_[A-Za-z0-9]{20,}|ntn_[A-Za-z0-9]{20,}|api\.notion\.com|NOTION_TOKEN/.test(client);
  if (leaks) fail('Notion token/host found in client code: Notion writes happen only in scripts/notion-mirror.mjs (GitHub Actions secrets)'); else ok('no Notion credentials or API calls in client code'); }

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log('\nall checks passed');
