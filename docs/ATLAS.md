# Atlas — the knowledge system (tree + cross-links + graph + cards)

Learning Galaxy is the **source of truth**. Notion is a **one-way, export-friendly mirror** (Galaxy → Notion), never an editing source.

## What it is
- One synced collection, `knowledge` (`knowledge/<id>` in `lg_docs`), separate from `topics`, so existing topics, notes, resources and
  progress are never touched. An Atlas item may point at a topic (`topicRef`) and shows its status read-only; the Brain stays the owner.
- Each item: stable `id` (`k-<slug>-<rand>`, never changes on rename/move), `title`, `type` (area/topic/concept/resource/project/note),
  `notes`, `links[]` (YouTube, Instagram, any URL; previews), `meta` (status, progress, tags, pinned, reviewed, inbox),
  **one** `parent` (its place in the tree) and any number of labelled `rels[{to,label}]` (cross-links; backlinks are derived).
- UI (`app/lg-knowledge.js`, tab **Atlas**): nested tree with drag-and-drop, 2D graph, 3D graph (hover cards, rotation speed, FX toggle),
  cards, item editor, search over titles + notes + tags with related suggestions and live discovery (Wikipedia, Hacker News), quick
  capture to an Inbox, pin/review, undo, JSON/CSV/Markdown export, JSON import.
- Logic (`app/lg-knowledge-core.js`) is pure and shared by the browser, tests and the Notion connector.

## Safety rules
- Nothing here migrates or rewrites existing data. There is no bulk import of topics (ask first if wanted).
- Import of a backup never deletes: new ids are created; for an existing id the newer copy wins and the replaced local version is kept
  as a `(previous)` copy; older incoming copies are skipped.
- Sync uses the existing cloud sync (last-writer-wins per item, tombstones for deletes, offline edits queue until online).
  A child that arrives before its parent shows at top level until the parent syncs; nothing is rewritten.
- Deleting an item moves its children up one level and removes cross-links to it (Undo restores all of it).

## Notion mirror (always on, one-way, server-side)
Runs in **GitHub Actions** (`.github/workflows/notion-mirror.yml` → `scripts/notion-mirror.mjs`): every 15 minutes, shortly after you edit
(the app asks for a run when a GitHub token is set in ⚡ App → Builder), from Atlas → ⋯ → *Mirror now*, and from Actions → Run workflow.
- Writes only into one child page of “Arpith's Learning Galaxy Book”: the **Galaxy** hub (earlier versions called it “Galaxy Atlas (mirror)”; it is renamed in
  place, nothing is moved or duplicated). The Book's own content is never edited. The hub is organised like a small library:

  ```
  Galaxy                   Start here (stats + how to read it) · the "All items" database · three generated pages
  ├─ All items             every Atlas item as one row with its full notes, links, IDs (the exportable data layer)
  ├─ Books                 one book per category (AI, System design, Cloud & DevOps, …)
  │   └─ <Book> (n)        one chapter per subcategory (LLMs & transformers, Agents · RAG · prompting, …)
  │       └─ <Chapter> (n) items grouped by area: status icon, link to the item's page, progress, one-line summary
  ├─ Index                 every item A–Z with its book › chapter
  └─ Export guide          how to download everything from Notion and rebuild the tree from the columns
  ```
  Books/chapters follow the categories you manage in Atlas → ⚙ Categories. Generated pages (`scripts/lib/notion-books.mjs`) are found by a stable key (title
  without the “(n)” count), carry a grey `rev` marker in their first callout and are rewritten only when their content changes, so a quiet run writes nothing.
  A category that becomes empty keeps its page, marked empty; nothing generated is ever deleted.
- Each row has plain export-friendly columns — `Galaxy ID`, `Parent ID`, `Path`, `Relations (label>ID)`, `Notes`, `Links`, `Status`,
  `Progress`, `Tags`, `Pinned`, `Updated` — plus Notion relations `Parent` and `Related`, so the structure survives CSV/Markdown export
  (Notion: ••• → Export) and can be rebuilt from IDs.
- Deleted in Galaxy ⇒ the row is flagged `Archived in Galaxy`, never deleted. Notion-side edits are overwritten, never read back.
- Work is done in bounded batches and resumes until nothing remains; `MODE=dry` writes nothing. The outcome is recorded in the cloud doc
  `meta/notionSync`, which the Atlas tab shows as a badge (“Notion ✓ 5 min ago”). Quiet runs (nothing changed) do not rewrite it.
- Credentials: the Notion token is the repo **Actions secret `NOTION_TOKEN`** (with the existing `SUPABASE_URL` / `SUPABASE_SERVICE_KEY`).
  It never reaches the app or the repo, and the script redacts tokens from errors. `scripts/check.mjs` fails if a Notion token/host
  appears in client code. The Book page must stay shared with the Notion integration.
- Rotate the token: `printf '%s' '<new>' | gh secret set NOTION_TOKEN -R ArpithPaliwal/Learning-Galaxy`.

## Extras
- **Start from my Brain** (opt-in; empty-state button and ⋯ menu): creates Atlas items for your categories/topics that *point at* the topics
  (`topicRef`), turns prerequisites into “prerequisite for” links, is idempotent and fully undoable. Topics are never written.
- **Review** (🔁): steps through items not reviewed in 7 days (Reviewed / Snooze 3 days / Open / Skip).
- **Insights** (📊): hubs, orphans, items due, Inbox size and possible links; the editor also lists **Suggested links** (one click).
- Atlas items appear in the ⌘ command bar (Ctrl+K). Shortcuts in Atlas: `/` search, `n` new item, Ctrl+Z undo.

## Tests
`tests/knowledge.test.mjs` (creation, nesting, cycles, cross-links, search, editing, import/export, offline changes, two-device sync),
`tests/notion-mirror.test.mjs` (idempotence, structure, Book untouched, archive, dry run, batching), `tests/notion-books.test.mjs` (books/chapters/index/guide, rename of the old section, no deletes, Notion block limits) and `tests/notion-sync-runner.test.mjs`
(the Actions runner: batching, status doc, redaction, dry mode, workflow wiring).
Run `npm run check && npm test && npm run build`.

## Domains, research and full screen
- **Domain colours** (default): every item gets a domain automatically from its words, or from its nearest ancestor — AI (general), LLMs & transformers,
  Agents/RAG/prompting, Deep learning, Machine learning, Vision & multimodal, MLOps & evals, Math & stats, System design, DSA, Backend & data,
  Web & frontend, DevOps & cloud, Career & interviews, Other. Override per item (editor → Domain). Other modes: type, status, progress, tag, my colours.
  The domain is also a `Domain` column in the Notion mirror.
- **Research with Claude Code**: item editor → “Find resources with Claude”, Atlas ⋯ → “Research all”, Jarvis (`atlas_research`), Mondays, or Actions →
  *Atlas research*. Claude searches the web/YouTube, verifies each page, and attaches ≤4 links per item through `scripts/atlas-attach.mjs`, which is
  append-only (no deletions/edits, only public http(s) links, de-duplicated, `src:"claude"` provenance, items retried after 14 days). Prompt: `jobs/atlas-research.md`.
- **Full screen** (⛶): dotted canvas, one small card per item (colour, type, domain, progress, resource count), every hierarchy line and labelled
  cross-link drawn; drag cards (positions are remembered per device), pan/zoom (wheel or pinch), click a card to highlight its connections and see its
  details, double-click to open the editor, `Esc` exits. Layout is deterministic (`layoutCards` in the core) and never overlaps cards.
- **Agents** can do all of this through tools — see `docs/AGENT.md`.

## Categories → subcategories
Two levels: main categories (AI, System design, DSA, Cloud & DevOps, Software engineering, Career, Other) each with subcategories (AI → LLMs & transformers,
Agents · RAG · prompting, Deep learning, Machine learning, Vision, MLOps & evals, Math…). A category has a base colour and its subcategories are **shades** of it.
Colour modes: *category* (default) and *subcategory*. Filter with the chips above the tree (category, then subcategory). The tree keeps parents of matches as dimmed context.
The filter also applies to the graphs, cards and full screen. Items are sorted automatically from their words (built-in rules plus your keywords), or inherit from
their parent; set one by hand in the editor (a whole category or one subcategory). **⚙ Categories** lets you add, rename, recolour, reorder and remove categories,
subcategories and keywords. They are stored in the cloud doc `meta/atlasTaxonomy` and sync to every device; items are never changed. Notion gets `Category` and `Domain` (subcategory) columns.
Full screen: **▦ Group** splits the map into one labelled area per category, and **Spacing** goes from snug to very airy. Dragged positions are kept per layout.

## Meaning search (free, on-device)
Search finds notes by what you mean, not just the exact words, in Atlas search, full-screen “Find a card”, Ctrl+K and Jarvis. A small sentence-embedding model
(all-MiniLM-L6-v2, ~23 MB, quantized) runs in a Web Worker on your device and is cached after the first download. Vectors are cached in IndexedDB, so each note
is embedded once. No data leaves the device and there is no cost. Ranking blends meaning with word matches and a concept dictionary for everyday phrasing,
which is also the fallback when the option is off, still loading, or unavailable (and what headless agents use).
Toggle: the 🧠 badge in the search panel, or Atlas ⋯ → Meaning search.

## Closing things (phone-friendly)
Every pop-up has a large ✕ (modals, ⚡ App panel, command bar, search, full screen, cards, labs), and the phone’s **Back** button or Esc closes the top-most one
instead of leaving the app (`app/lg-close.js`).

## Tiles mode
▦ Tiles is a view next to 2D / 3D / Cards: the dotted canvas with one small card per item and all connections, inside the Atlas. ⛶ makes it full screen and ⤡ brings it back. ⛶ Tiles full screen in the top bar goes straight to full screen. An “About …” focus (from Jarvis, or `api.openFull({about})`) shows only what is about a subject plus its direct connections, with a ✕ chip to show everything again. If nothing matches, it says why and offers “Show everything”. Selecting a tile opens its notes, related items and resources inside the map; “+ More” expands the full notes and resource list. The built-in Jarvis panel can be hidden/shown and toggled between small and large, asks about the selected tile with its notes/resources as context, and offers the existing mic control.

Selecting a tile in Tiles opens a details table beside the summary: **Notes** (full text), **Videos** (YouTube/Vimeo thumbnails that play in place) and **Resources** (link previews), plus the relationships. On phones Jarvis docks as a one-line bar under the details.

## Reels & Clips, research format, and the course
**Getting a Reel in.** Install Galaxy as an app on Android: *Share → Learning Galaxy* is offered for any Instagram Reel (`share_target` in the manifest). Galaxy opens Library → **Reels & Clips** with the Reel saved and the research screen open. On iPhone, paste the link with ＋ Add Reel (iOS has no web share target). Jarvis can do it too: `reel_save {url, caption}`.
**Research screen.** Shows the original Reel (Instagram's own player), the caption/transcript you pasted, what you want from it, and the **instructions, prefilled and editable** (Reset / Save as my default). Then choose the engine: **Now** (your AI key, seconds, works from the caption/notes only, it cannot watch the video) or **Claude Code** (queued on GitHub; can use the web; result appears on the same Reel). The answer always has the same fixed JSON format (`lg-reels-core.js` → `FORMAT_SPEC`): title, summary, what the Reel said, takeaways, next steps, prerequisites, resources, category + subcategory (your taxonomy), level, kind, hashtags, confidence, access note.
**Add to knowledge base.** Nothing is written until you press it. Before that you can change the title, category, subcategory, level, hashtags and untick resources. It creates one Atlas item under **Reels & Clips** (stable id `k-reel-<reel id>`, so it never duplicates), with the original Reel as the first link, the sections in the notes, and "prerequisite for" links from existing items whose titles match the prerequisites.
**Course.** 🎓 Course (Atlas bar) is the whole graph as one ordered course. Order = prerequisite links first (`prerequisite for`, `leads to`, `requires`, `depends on`…), then level, then category. It is never stored: it is recomputed from the graph, so every graph change updates it. Hashtags toggle the view: level (`#basics #intermediate #advanced`, from a tag, the title words, or depth in the chain), topic (category/subcategory) and where it came from (`#instagram #brain #course #captured`). Several tags inside one row mean any of them; across rows, all of them. Jarvis: `atlas_course {tags}`.
**Your existing courses.** Atlas ⋯ → *Add my Courses to the Atlas* turns each course into an area and each module into a lesson chained in order, with its videos as previewable links. Adds only; it can be repeated safely (new videos are appended).


## Video text (descriptions + transcripts)
Every YouTube link on an item can carry the video's **description** and **captions** (`desc`, `text`, `tk` = captions / auto captions / description / none). They come from YouTube itself (`scripts/yt-text.mjs`; captions via `yt-dlp` because YouTube hides them from plain requests), never from a model, and are trimmed (800 / 8,000 characters). They are searched by Atlas search (results say "video text" and show the matching line), by meaning search, tiles "about", and Jarvis; a tile shows them under the video. If a video has no captions the description is kept; if neither exists the link is marked `none` and not retried. Notion does not receive the text.
**Where it runs matters:** YouTube blocks GitHub's servers ("Sign in to confirm you're not a bot"), so the GitHub run (Atlas ⋯ → 🎬 Fetch…, Jarvis `atlas_video_text`, Actions → "Video text", after each Claude research, daily) only saves the short description. **Real transcripts come from your PC**: the nightly task (mirror.cmd) runs `atlas-attach.mjs enrich 40 --upgrade` with yt-dlp, giving each description-only video one caption attempt (`tt` = when tried, so no endless retries). Run it by hand any time: `npm run video-text`. Log: %LOCALAPPDATA%/learning-galaxy/video-text.log. Test one video on GitHub without changing data: Actions → Video text → probe.

## Paste anything
Paste an **Instagram Reel/post or YouTube video/playlist** link anywhere in Galaxy (Ctrl+V, or long-press → Paste; not inside a text box), tap 📋 in Reels & Clips, drop it in the Atlas ⚡ Capture box, share it from the phone, or give it to Jarvis (`save_link`). **Instagram:** it is saved to Reels & Clips, researched with your AI key using your instructions, and added to the knowledge base (category, hashtags, prerequisite links); the result screen then shows what it did. **YouTube:** it is added under **Saved videos** with its title and channel, and its description/transcript are fetched (transcript on the nightly PC run). Pasting the same link twice never duplicates, and a video already attached to another item is reported instead of copied. The switch in Reels & Clips (**Do everything automatically**, on by default) can be turned off so a pasted Reel is only saved. With no AI key the Reel is still saved and Claude Code is queued instead (if GitHub is connected). Undo (Atlas ↶) removes what was added.

### When the link is not understood, and new categories
**Everything is editable.** The result screen is a form: summary, what it said, takeaways, next steps, what to learn first, resources (Label | URL per line), title, category, subcategory, level and hashtags. **Save my edits** keeps them on the Reel; **Add to knowledge base** uses them. If the AI cannot identify a link, or you would rather not use it, **✍ Fill it in myself** gives the same form pre-filled with the Reel's own text and a guessed category, labelled "written by hand" (nothing is invented). A pasted Reel whose research failed stays saved and opens this screen.
**Categories grow with your knowledge base.** The AI is shown a map of what your knowledge base holds (each category and subcategory, counts, example titles). It must pick the closest existing category/subcategory; only if the topic clearly belongs nowhere may it propose ONE new subcategory (under an existing category) or, if no category fits, a new category, each with 3-6 keywords. The result screen shows the suggestion (✨, editable name, untick to refuse). On Add it is created in your categories (meta/atlasTaxonomy, synced; editable in Atlas → ⚙ Categories), a new category gets the palette colour furthest in hue from your existing ones, and its keywords make later items of that kind land there by themselves. In automatic mode it is created without asking, and the toast says so. Claude Code results use the same format and are normalised when shown.

## Saved websites

Paste (or share from the phone, or type in Library → Websites) any web page link. Galaxy reads the page on the server (`/api/site-proxy`, public hosts only, every redirect and resolved address re-checked), writes a description (your AI when a key is set, otherwise an honest extractive one from the page itself), files it in a category, adds hashtags and stores ONE Atlas resource under **Saved websites** (`k-site-…`, stable per page: the same link never duplicates, tracking parameters and `www`/`http` are ignored).

- The page text is kept on the link (`tk:"page"`, like a video transcript): search finds a word only the page says, the topic (`ai`), a tag, the category, and by meaning. It never goes to Notion.
- Re-describe replaces only the generated description; "MY NOTES", your tags and other links stay.
- Pure logic: `app/lg-sites-core.js`; UI: `app/lg-sites.js`; fetching: `scripts/lib/site-fetch.mjs`; tests: `tests/sites.test.mjs`.
- Assistants (Claude, Hermes, any MCP/REST client) use the same registry: `site_add`, `site_describe`, `site_search`, `site_list`, `video_add`, `reel_add`, `atlas_categories`, `atlas_categorize` plus all `atlas_*` tools. See `docs/MCP.md`.
