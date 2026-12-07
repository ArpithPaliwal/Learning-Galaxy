# Agents: operating the whole Galaxy (Jarvis, Hermes, Claude Code, small models)

One typed **tool registry** is the only way an agent reads or changes the Galaxy. It is designed so a weak model succeeds.

| Where | File | Used by |
|---|---|---|
| Protocol, parser, validation, loop (pure) | `app/lg-agent-core.js` | everything |
| In-app tools (live data, Atlas, plan, courses, Brain…) | `app/lg-agent.js` → `window.LGAgent` | Jarvis (⚙ Agent mode, on by default) |
| Headless tools on the cloud database | `scripts/galaxy-tools.mjs` | Hermes on the PC, Claude Code, scripts, local models |

## The protocol (what a model has to learn — about 60 tokens)
Reply with **exactly one JSON object**: `{"tool":"<name>","args":{…}}` to act, or `{"final":"<answer>"}` to finish.
The app answers `RESULT: {"ok":true,"result":…}` or `{"ok":false,"error":…,"hint":…}` and the model continues. Max 12 steps.

## Why small models cope
- **Forgiving input**: code fences, prose around the JSON, single quotes, trailing commas, unquoted keys, flat args, arrays of calls,
  `name/action/function` instead of `tool`, truncated JSON, `<think>` blocks are all accepted.
- **Repair, not rejection**: typo’d tool → “did you mean”; misnamed argument (`name`→`title`, `q`→`query`) is remapped; `"3"`, `"yes"`,
  `"tomorrow"`, `"Topics"` are coerced; missing/invalid arguments return the exact rule plus an example call.
- **No guessing of ids**: tools accept an id *or* a title; ambiguous titles return candidate ids. Lists are bounded and large results are truncated.
- **Safety rails**: repeated identical calls are cut off, step cap, format-error retries, a model can never approve its own destructive call
  (`atlas_delete`, `app_action` ask the human; `confirm:true` from a model is ignored). Atlas writes are undoable (`atlas_undo`).
- **Small prompt**: `systemPrompt()` is about 7k characters (~1.8k tokens) for the 44 in-app tools and 3.6k for the 17 headless ones, including two worked examples (`node scripts/galaxy-tools.mjs prompt`).

## Using it
- **Jarvis**: just talk. Jarvis always works through the tools (the old one-shot `actions` block is only a fallback if the tool scripts fail to load). Its prompt starts with an APP MAP of every screen and feature, so it never claims something is impossible. Messages sent while it is busy are queued.
- **Hermes / Claude Code** (outside the app): `node scripts/galaxy-tools.mjs catalog | prompt | call <tool> '<json>'`, or pipe a model’s raw reply to
  `… step`. Needs `SUPABASE_URL` + `SUPABASE_SERVICE_KEY` (the same cloud secrets). Delete needs `GALAXY_ALLOW_DELETE=1`.
- **Any other agent / model**: give it `systemPrompt()` and run `AgentCore.run({llm, reg, goal})` — `llm(messages) → text` is the only thing you supply.

## Adding a tool
Add one entry to `DEFS` in `app/lg-agent.js` (and `defs` in `scripts/galaxy-tools.mjs` if it should be headless): name, group, one-line doc, args
(`'str*'` required string, `'a|b|c'` enum, `{t:'int',min,max,def}`), `write`/`danger`, and `run(args)`. Validation, hints, the catalog and the prompt follow automatically.
Tests: `tests/agent-core.test.mjs`, `tests/galaxy-tools.test.mjs`.

## Any AI provider
Jarvis runs on whatever is set in ⚡ App → AI brain (Groq, Gemini, OpenRouter, Cerebras, Claude, OpenAI, local Ollama/LM Studio, any OpenAI-compatible API).
For agent steps the app asks the provider for **JSON mode** (`response_format: json_object` / Gemini `responseMimeType`) at temperature 0.2. Models without
JSON mode are detected on the first 400 error and remembered, so they get plain text, which the forgiving parser handles. 429 rate limits are retried twice with
back-off. Long runs are **compacted** (older steps folded into one summary line each) so free tiers with small token-per-minute limits keep working.

## Opening and using anything
- `open {target}`: any screen, sub-screen, panel or view by name (“atlas full screen”, “library tasks”, “ai settings”, “cloud sync”, “neural lab”…), or any
  topic / course / Atlas item / path / task by name **or meaning**.
- `ui_read` → `ui_controls` → `ui_click` / `ui_fill` / `ui_close`: read the current screen and use any visible button, field or menu the way you would
  (top-most pop-up first). Buttons that delete, clear, reset, sign out… ask you first.
- `search` and `atlas_search` use **meaning search** (see docs/ATLAS.md): plain English finds the right concept.
- The prompt tells the model what is on screen right now.

## Voice (talk mode)
🎙 starts a hands-free conversation: listening → (you pause) → thinking → speaking → listening… It is half-duplex, so the mic is closed while Jarvis speaks
and it never hears itself. While it speaks, tap the orb or ⏭ to interrupt and talk; ■ ends the conversation. The mic button is lit only while it is really
listening. Errors (blocked mic, no recognition) end talk mode with a clear message instead of a mic that only *looks* on. Uses the browser’s speech
recognition (Chrome/Edge, Android Chrome) and speech synthesis, with a watchdog for phones that never report the end of speech.

- `atlas_tiles {about, category, fullscreen}`: open the Tiles map showing everything about a subject (by meaning) plus its connections, e.g. “open everything about fine tuning in full screen”.

## MCP and REST (Claude, ChatGPT and other assistants)

The same tool registry is also served as an MCP server (`/api/mcp` on Netlify, or the local stdio `scripts/galaxy-mcp.mjs`) and as a REST API with a generated OpenAPI document (`/api/v1/*`), so Claude.ai, Claude Desktop, Claude Code and any other assistant can operate the Galaxy. The tool list is generated from the registry, so every tool added here appears there automatically. Setup, keys and security model: `docs/MCP.md`.
