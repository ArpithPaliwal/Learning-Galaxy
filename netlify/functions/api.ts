// Netlify Function (v2): REST twin of the MCP server for assistants that are not MCP clients (ChatGPT actions, curl, Hermes).
//   GET /api/v1/tools · POST /api/v1/tools/<name> (JSON body = args) · GET /api/v1/openapi.json
// Auth: Authorization: Bearer <GALAXY_API_KEY> only (no ?key= here). Same env, limits and registry as /api/mcp.
import { handleHttp } from '../../scripts/lib/galaxy-service.mjs';

declare const process: { env: Record<string, string | undefined> };

export const config = { path: ['/api/v1', '/api/v1/*'] };

export default async (req: Request): Promise<Response> => handleHttp(req, { env: process.env });
