// Netlify Function (v2): remote MCP server at /api/mcp so Claude (claude.ai, Desktop, Code) and other MCP clients can operate the Galaxy.
// Auth: Authorization: Bearer <GALAXY_API_KEY>, or ?key=<GALAXY_API_KEY> (this path only, for clients that take just a URL).
// Env: SUPABASE_URL, SUPABASE_SERVICE_KEY, GALAXY_API_KEY (>= 24 chars), optional LG_USER_ID, GALAXY_ALLOW_DELETE=1.
// Never log keys or bodies. All logic lives in scripts/lib/galaxy-service.mjs.
import { handleHttp } from '../../scripts/lib/galaxy-service.mjs';

declare const process: { env: Record<string, string | undefined> };

export const config = { path: ['/api/mcp', '/api/mcp-companion'] };

export default async (req: Request): Promise<Response> => handleHttp(req, { env: process.env });
