// OAuth dynamic client registration (RFC 7591) for MCP clients. Stateless: see lib/server/oauth.js.
import { registerClient } from "@/lib/server/oauth.js";
import { OAUTH_CORS, oauthJson, oauthReady, notReady } from "@/lib/server/oauth-http.js";

export async function POST(request) {
  if (!oauthReady()) return notReady();
  const body = await request.json().catch(() => null);
  const r = registerClient(body);
  return oauthJson(r.body, r.status);
}
export const OPTIONS = () => new Response(null, { status: 204, headers: OAUTH_CORS });
