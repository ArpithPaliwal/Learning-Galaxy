# Connect an assistant to your Galaxy (MCP + REST)

Learning Galaxy exposes its typed tool registry (`scripts/galaxy-tools.mjs`) in three ways:

| Surface | For | Where |
|---|---|---|
| Remote MCP (Streamable HTTP, JSON-RPC 2.0) | claude.ai, Claude Code, any MCP client | `https://learning-galaxy-arpit.netlify.app/api/mcp` |
| Local stdio MCP | Claude Desktop / Claude Code on your PC | `node C:/Users/arpit/learning-galaxy/scripts/galaxy-mcp.mjs` |
| REST + OpenAPI 3.1 | ChatGPT actions, Hermes, curl, scripts | `/api/v1/tools`, `/api/v1/tools/<name>`, `/api/v1/openapi.json` |

**The tool list is generated from the registry.** Add a tool to `makeTools` and it shows up in `tools/list`, the REST catalog and `openapi.json` with its schema and read-only/destructive annotations: nothing here to edit. Failed calls come back with an `error` and a `hint` (and `isError: true` over MCP) so the assistant can repair the call.

## 1. Set it up once (Netlify)

Site settings → Environment variables:

| Variable | Value |
|---|---|
| `SUPABASE_URL` | your Supabase project URL |
| `SUPABASE_SERVICE_KEY` | the service-role key (**only ever here**, never in the browser app) |
| `GALAXY_API_KEY` | a long random key, at least 24 characters (below) |
| `LG_USER_ID` | optional; needed only if the project has several users |
| `GALAXY_ALLOW_DELETE` | optional; `1` lets the delete tools run. Leave unset |

Generate a key:

```
node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
```

Redeploy after changing variables. Until a key of 24+ characters is set, every request answers `503 GALAXY_API_KEY not configured`.

## 2. Connect

**Claude Code**
```
claude mcp add --transport http galaxy https://learning-galaxy-arpit.netlify.app/api/mcp --header "Authorization: Bearer <key>"
```

**claude.ai (custom connector)**: Settings → Connectors → Add custom connector, URL
`https://learning-galaxy-arpit.netlify.app/api/mcp?key=<key>` (the connector form has no header field, so the key goes in the URL; `?key=` is accepted on `/api/mcp` only).

**Claude Desktop (local stdio, no Netlify needed)**: add to `claude_desktop_config.json`:
```json
{
  "mcpServers": {
    "galaxy": {
      "command": "node",
      "args": ["C:/Users/arpit/learning-galaxy/scripts/galaxy-mcp.mjs"]
    }
  }
}
```
It reads `SUPABASE_URL` / `SUPABASE_SERVICE_KEY` from the environment or from `%LOCALAPPDATA%\learning-galaxy\mirror.env` (the same file the other scripts use), so no secrets go into the config. Claude Code works the same: `claude mcp add galaxy -- node C:/Users/arpit/learning-galaxy/scripts/galaxy-mcp.mjs`.

**ChatGPT / other assistants (REST)**: import `https://learning-galaxy-arpit.netlify.app/api/v1/openapi.json` as an action/tool schema, auth type *Bearer* with your key. (Some UIs cap the number of operations; use `GET /api/v1/tools` to pick a subset.)
```
curl -H "Authorization: Bearer <key>" https://learning-galaxy-arpit.netlify.app/api/v1/tools
curl -X POST -H "Authorization: Bearer <key>" -d '{"query":"RAG"}' https://learning-galaxy-arpit.netlify.app/api/v1/tools/atlas_search
```
Result shape is the same as the in-app agent: `{ok:true,result,...}` or `{ok:false,error,hint}`. HTTP is 200 even for `ok:false` (so the hint reaches the assistant); 400 = body is not a JSON object, 404 = unknown tool, 401/429/503 = auth, rate limit, not configured. The key is **Bearer only** on `/api/v1/*`.

**Hermes**: point it at the REST API (or the stdio server above); `node scripts/galaxy-tools.mjs call <tool> '<json>'` stays available locally.

## 3. Security model

- The Supabase **service key lives only in Netlify's environment** (or your PC's `mirror.env`). Clients only ever hold `GALAXY_API_KEY`.
- `GALAXY_API_KEY` grants **full read/write access to your Galaxy data**. Treat it like a password. Rotate it by changing the env var and redeploying; remove old connectors. A URL containing `?key=` ends up in logs/history of the client you paste it into: prefer the Bearer header where the client supports it.
- Delete tools are **off by default**. A remote caller can never approve its own destructive call; only `GALAXY_ALLOW_DELETE=1` set by you enables them.
- Keys are compared in constant time, 401s never say which part failed, nothing logs keys or bodies, requests are limited to 120 calls/minute per instance (repeated bad keys are throttled too) and bodies to 1 MB.
- CORS is open (`*`) because auth is the key, not the origin.

## 4. Things to say

- "Save https://example.com to my Galaxy and describe it."
- "Find everything about RAG and tell me what I'm missing."
- "Add this YouTube video to my fine-tuning notes: <url>"
- "What is due for review this week? Add a task to read the LoRA paper tomorrow."
- "Group my loose notes about agents under one parent."

For websites, videos and reels the assistant reads the returned page excerpt and then writes the description itself (the server instructions tell it to search before creating and never to delete without you).
