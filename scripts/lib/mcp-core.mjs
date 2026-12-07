// Learning Galaxy — MCP core (pure: no I/O except what the caller injects).
// Turns the typed tool registry (app/lg-agent-core.js makeRegistry) into:
//   - MCP tool definitions (JSON Schema + annotations)         toolSchemas(reg)
//   - an MCP server over JSON-RPC 2.0                          handleJsonRpc(msg, opts) / handleRaw(text, opts)
//   - an OpenAPI 3.1 document for the REST twin                openApiDoc(reg, opts)
// Everything is derived from the registry: new tools appear automatically, no tool name is hard-coded here.
import AC from '../../app/lg-agent-core.js';

export const PROTOCOL_VERSION = '2025-03-26';
export const SUPPORTED_PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
export const DEFAULT_SERVER_INFO = { name: 'learning-galaxy', version: '1.0.0' };

export const DEFAULT_INSTRUCTIONS = `You are connected to Learning Galaxy, the user's personal knowledge base (Atlas tree of notes/topics/resources, Brain topics, tasks).
How to work with it:
- Start with overview or atlas_search. SEARCH BEFORE YOU CREATE so you do not duplicate items; reuse the parent that already exists.
- Tools accept an id (from a search/list result) or, for most references, an exact-ish title. If a title is ambiguous the error lists candidate ids: pick one and call again.
- To save a website, video or reel use the site_*, video_* and reel_* tools when they are listed. They return a page excerpt: READ it, then call site_describe (or the matching describe tool) to write a proper description in your own words. Do not leave the raw excerpt as the description.
- Read the "hint" of any failed call and fix the arguments; do not repeat the identical call.
- Report exactly what changed after you write. Never claim something you did not do.
- NEVER delete anything on your own initiative. Destructive tools are off unless the human enabled them; if refused, tell the user what you wanted to do and ask.`;

/* ------------------------------------------------------------------ schemas */
function argSchema(spec) {
  const d = spec.doc ? String(spec.doc) : '';
  switch (spec.t) {
    case 'int': case 'num': {
      const s = { type: spec.t === 'int' ? 'integer' : 'number' };
      if (spec.min != null) s.minimum = spec.min; if (spec.max != null) s.maximum = spec.max; if (spec.def !== undefined) s.default = spec.def;
      if (d) s.description = d; return s;
    }
    case 'bool': { const s = { type: 'boolean' }; if (spec.def !== undefined) s.default = spec.def; if (d) s.description = d; return s; }
    case 'date': return { type: 'string', description: (d ? d + ' ' : '') + 'Date YYYY-MM-DD (today/tomorrow also accepted).' };
    case 'enum': { const s = { type: 'string', enum: [...spec.enum] }; if (spec.def !== undefined) s.default = spec.def; if (d) s.description = d; return s; }
    case 'list': { const s = { type: 'array', items: { type: 'string' }, description: (d ? d + ' ' : '') + 'List of strings (a comma-separated string is also accepted).' }; if (spec.max) s.maxItems = spec.max; return s; }
    case 'obj': return { type: 'object', ...(d ? { description: d } : {}) };
    default: { const s = { type: 'string' }; if (spec.max) s.maxLength = spec.max; if (spec.def !== undefined) s.default = spec.def; if (d) s.description = d; return s; }
  }
}

/** JSON Schema (type:object) for one tool's arguments. */
export function inputSchema(tool) {
  const properties = {}, required = [];
  for (const [k, spec] of Object.entries(tool.args || {})) { properties[k] = argSchema(spec); if (spec.req) required.push(k); }
  return { type: 'object', properties, required, additionalProperties: true };
}

function describeTool(reg, t) {
  let ex = ''; try { const e = AC.detail(reg, t.name).example; if (e) ex = ' Example: ' + JSON.stringify(e.args || {}); } catch { /* optional */ }
  const flags = (t.write ? ' [changes data]' : ' [read-only]') + (t.danger ? ' [destructive: refused unless the human enabled it]' : '');
  return `${t.doc}${flags}${ex}`.trim();
}

/** MCP tool list entries: {name, description, inputSchema, annotations}. */
export function toolSchemas(reg) {
  return [...reg.tools.values()].map((t) => ({
    name: t.name,
    description: describeTool(reg, t),
    inputSchema: inputSchema(t),
    annotations: {
      title: t.name.replace(/_/g, ' '),
      readOnlyHint: !t.write,
      destructiveHint: !!t.danger,
      idempotentHint: !t.write,
      openWorldHint: false,
    },
  }));
}

/* ------------------------------------------------------------------ JSON-RPC / MCP */
const rpcErr = (id, code, message, data) => ({ jsonrpc: '2.0', id: id === undefined ? null : id, error: { code, message, ...(data !== undefined ? { data } : {}) } });
const rpcOk = (id, result) => ({ jsonrpc: '2.0', id, result });
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);

/** Handle ONE JSON-RPC message object. Returns a response object, or null for notifications. Never throws. */
export async function handleJsonRpc(msg, { reg, ctx = {}, serverInfo = DEFAULT_SERVER_INFO, instructions = DEFAULT_INSTRUCTIONS } = {}) {
  if (!isObj(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return rpcErr(isObj(msg) ? msg.id : null, -32600, 'Invalid Request');
  const hasId = Object.prototype.hasOwnProperty.call(msg, 'id') && msg.id !== undefined;
  const id = hasId ? msg.id : null; const p = isObj(msg.params) ? msg.params : {};
  const reply = (r) => (hasId ? r : null); // notifications never get a response
  try {
    switch (msg.method) {
      case 'initialize': {
        const want = typeof p.protocolVersion === 'string' ? p.protocolVersion : PROTOCOL_VERSION;
        return reply(rpcOk(id, { protocolVersion: SUPPORTED_PROTOCOLS.includes(want) ? want : PROTOCOL_VERSION, capabilities: { tools: { listChanged: false } }, serverInfo, instructions }));
      }
      case 'notifications/initialized': case 'notifications/cancelled': return null;
      case 'ping': return reply(rpcOk(id, {}));
      case 'tools/list': return reply(rpcOk(id, { tools: toolSchemas(reg) }));
      case 'tools/call': {
        if (typeof p.name !== 'string' || !reg.tools.has(p.name)) return reply(rpcErr(id, -32602, `Unknown tool: ${AC.clip(p.name, 60)}`, { hint: 'Call tools/list for the available tools.' }));
        if (p.arguments != null && !isObj(p.arguments)) return reply(rpcErr(id, -32602, 'arguments must be an object'));
        const r = await AC.call(reg, p.name, p.arguments || {}, { ...ctx });
        return reply(rpcOk(id, { content: [{ type: 'text', text: JSON.stringify(r) }], ...(r.ok ? {} : { isError: true }) }));
      }
      case 'resources/list': return reply(rpcOk(id, { resources: [] }));
      case 'prompts/list': return reply(rpcOk(id, { prompts: [] }));
      default: return hasId ? rpcErr(id, -32601, 'Method not found') : null;
    }
  } catch {
    return reply(rpcErr(id, -32603, 'Internal error')); // never leak internals
  }
}

/** Handle a raw JSON text (single message or batch). Returns {status, body|null}: body is an object/array to serialise, null = no content (202). */
export async function handleRaw(text, opts) {
  let data; try { data = JSON.parse(text); } catch { return { status: 200, body: rpcErr(null, -32700, 'Parse error') }; }
  if (Array.isArray(data)) {
    if (!data.length) return { status: 200, body: rpcErr(null, -32600, 'Invalid Request') };
    const out = (await Promise.all(data.map((m) => handleJsonRpc(m, opts)))).filter(Boolean);
    return out.length ? { status: 200, body: out } : { status: 202, body: null };
  }
  const r = await handleJsonRpc(data, opts);
  return r ? { status: 200, body: r } : { status: 202, body: null };
}

/* ------------------------------------------------------------------ OpenAPI (REST twin) */
export function openApiDoc(reg, { serverUrl = '', version = '1.0.0' } = {}) {
  const paths = {
    '/api/v1/tools': { get: { operationId: 'listTools', summary: 'List every tool with its JSON Schema', responses: { 200: { description: 'Tool catalog' } } } },
  };
  for (const t of reg.tools.values()) {
    const sch = inputSchema(t);
    paths['/api/v1/tools/' + t.name] = { post: {
      operationId: t.name, summary: describeTool(reg, t).slice(0, 300), tags: [t.group],
      'x-readOnly': !t.write, 'x-destructive': !!t.danger,
      requestBody: { required: false, content: { 'application/json': { schema: sch } } },
      responses: { 200: { description: 'Tool result: {ok:true,result} or {ok:false,error,hint}', content: { 'application/json': { schema: { $ref: '#/components/schemas/ToolResult' } } } }, 400: { description: 'Body is not a JSON object' }, 401: { description: 'Missing or wrong API key' }, 404: { description: 'Unknown tool' }, 429: { description: 'Rate limited' } },
    } };
  }
  return {
    openapi: '3.1.0',
    info: { title: 'Learning Galaxy tools', version, description: 'Typed tools over the Learning Galaxy knowledge base. Generated from the live tool registry. Failed validation returns HTTP 200 with ok:false plus an error and hint so an assistant can repair the call.' },
    ...(serverUrl ? { servers: [{ url: serverUrl }] } : {}),
    security: [{ bearerAuth: [] }],
    paths,
    components: {
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', description: 'GALAXY_API_KEY' } },
      schemas: { ToolResult: { type: 'object', properties: { ok: { type: 'boolean' }, result: {}, error: { type: 'string' }, hint: { type: 'string' }, candidates: { type: 'array', items: { type: 'object' } }, notes: { type: 'array', items: { type: 'string' } }, write: { type: 'boolean' } }, required: ['ok'] } },
    },
  };
}
