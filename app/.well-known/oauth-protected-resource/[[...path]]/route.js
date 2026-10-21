// OAuth protected resource metadata (RFC 9728) for the MCP server, at /.well-known/oauth-protected-resource and
// /.well-known/oauth-protected-resource/api/mcp. MCP clients start here when /api/mcp answers 401.
import { protectedResourceMetadata } from "@/lib/server/oauth.js";
import { OAUTH_CORS } from "@/lib/server/oauth-http.js";

export const GET = (request) => Response.json(protectedResourceMetadata(new URL(request.url).origin), { headers: { ...OAUTH_CORS, "Cache-Control": "public, max-age=3600" } });
export const OPTIONS = () => new Response(null, { status: 204, headers: OAUTH_CORS });
