// OAuth token endpoint: swaps a one-time code from the approve page (plus its PKCE verifier) for a token.
import { exchangeToken } from "@/lib/server/oauth.js";
import { OAUTH_CORS, oauthJson, oauthReady, notReady, formBody } from "@/lib/server/oauth-http.js";
import { supabaseAdmin } from "@/lib/supabase/admin.js";

export async function POST(request) {
  if (!oauthReady()) return notReady();
  try {
    const r = await exchangeToken(supabaseAdmin(), await formBody(request));
    return oauthJson(r.body, r.status);
  } catch (err) {
    console.error(err);
    return oauthJson({ error: "server_error", error_description: "Something went wrong. Try connecting again." }, 500);
  }
}
export const OPTIONS = () => new Response(null, { status: 204, headers: OAUTH_CORS });
