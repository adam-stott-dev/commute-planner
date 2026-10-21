// Backend for the approve page (/oauth/authorize), from this site's own pages only, with the person's session:
//   GET  ?<the authorization request>  is it valid, and which app is asking
//   POST { query }                     the person approved: returns the address to send them back to, with a code
import { checkAuthorizeRequest, approve, withParams } from "@/lib/server/oauth.js";
import { oauthReady } from "@/lib/server/oauth-http.js";
import { fromApp } from "@/lib/server/api.js";
import { currentUser } from "@/lib/supabase/server.js";
import { supabaseAdmin } from "@/lib/supabase/admin.js";
import { HAS_DB } from "@/lib/supabase/env.js";

export const dynamic = "force-dynamic";
const reply = (body, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

async function handle(request) {
  if (!HAS_DB || !oauthReady()) return reply({ error: "Sign-in for AI assistants isn't set up on this server yet." }, 503);
  if (!fromApp(request)) return reply({ error: "Not allowed." }, 403);
  const url = new URL(request.url);
  const query = request.method === "POST" ? String((await request.json().catch(() => ({}))).query || "") : url.search;
  const req = checkAuthorizeRequest(Object.fromEntries(new URLSearchParams(query)), url.origin);
  if (!req.ok) return reply({ error: req.error, redirect: req.redirect ?? null }, 400);
  const { user } = await currentUser();
  if (request.method === "GET") {
    const deny = withParams(req.redirectUri, { error: "access_denied", state: req.state, iss: url.origin });
    return reply({ client: req.client, signedIn: !!user, email: user?.email ?? null, deny });
  }
  if (!user) return reply({ error: "Please sign in first." }, 401);
  try {
    return reply({ redirect: await approve(supabaseAdmin(), { request: req, userId: user.id, origin: url.origin }) });
  } catch (err) {
    console.error(err);
    return reply({ error: "Something went wrong. Try again." }, 500);
  }
}

export { handle as GET, handle as POST };
