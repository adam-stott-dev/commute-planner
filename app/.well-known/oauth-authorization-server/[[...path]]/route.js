// OAuth authorization server metadata (RFC 8414): where MCP clients register, send people to sign in, and get tokens.
import { authorizationServerMetadata } from "@/lib/server/oauth.js";
import { OAUTH_CORS } from "@/lib/server/oauth-http.js";

export const GET = (request) => Response.json(authorizationServerMetadata(new URL(request.url).origin), { headers: { ...OAUTH_CORS, "Cache-Control": "public, max-age=3600" } });
export const OPTIONS = () => new Response(null, { status: 204, headers: OAUTH_CORS });
