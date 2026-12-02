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

## Notion mirror (server-side only)
`netlify/functions/notion-mirror.ts` (+ `_lib/notion-mirror.mjs`), route `POST /api/notion-mirror {"mode":"dry"|"sync"}`.
- Writes only into a **new child page** of “Arpith's Learning Galaxy Book” named **“Galaxy Atlas (mirror)”** (database “Galaxy Atlas items”).
  The Book's own content is never edited. Rows are matched by `Galaxy ID`, so re-running updates instead of duplicating.
- Each row has plain export-friendly columns — `Galaxy ID`, `Parent ID`, `Path`, `Relations (label>ID)`, `Notes`, `Links`, `Status`,
  `Progress`, `Tags`, `Pinned`, `Updated` — plus Notion relations `Parent` and `Related`, so the structure survives CSV/Markdown export
  (Notion: ••• → Export) and can be rebuilt from IDs.
- Deleted in Galaxy ⇒ the row is flagged `Archived in Galaxy`, never deleted. Notion-side edits are overwritten, never read back.
- Work is done in bounded batches; the app repeats the call until nothing remains. `dry` writes nothing.
- Credentials are **Netlify environment variables only** (never in the repo or client): `NOTION_TOKEN` (or `NOTION_API_KEY`),
  `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `GALAXY_OWNER_ID` (the only user allowed), optional `NOTION_BOOK_PAGE_ID`, `NOTION_SECTION_TITLE`.
  The caller must send their Supabase session token; the function verifies it, checks it is the owner, and reads their `knowledge`
  rows with *their* token (row-level security still applies). `scripts/check.mjs` fails if a Notion token/host appears in client code.
- Setup: Notion → Settings → Connections → create an internal integration, share the Book page with it, put the secret in Netlify env.

## Tests
`tests/knowledge.test.mjs` (creation, nesting, cycles, cross-links, search, editing, import/export, offline changes, two-device sync),
`tests/notion-mirror.test.mjs` (idempotence, structure, Book untouched, archive, dry run, batching, endpoint auth, no token leakage).
Run `npm run check && npm test && npm run build`.
