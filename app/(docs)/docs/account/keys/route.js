// Backend for the docs site's API keys page: GET lists, POST creates, DELETE ?id= revokes the signed-in person's
// keys. Same session cookie as the app, and only from this site's own pages.
import { handleKeyRequest } from "@/lib/server/key-accounts.js";
import { keyStoreConfig } from "@/lib/server/api-keys.js";
import { fromApp } from "@/lib/server/api.js";
import { currentUser } from "@/lib/supabase/server.js";
import { HAS_DB } from "@/lib/supabase/env.js";

export const dynamic = "force-dynamic";

const reply = (body, status) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

async function handle(request) {
  if (!HAS_DB || !keyStoreConfig()) return reply({ error: { code: "not_configured", message: "API keys aren't set up on this server yet." } }, 503);
  if (!fromApp(request)) return reply({ error: { code: "app_only", message: "Manage keys on the API keys page." } }, 403);
  const { user } = await currentUser();
  const body = request.method === "POST" ? await request.json().catch(() => ({})) : null;
  try {
    const r = await handleKeyRequest({ method: request.method, user, body, id: new URL(request.url).searchParams.get("id") });
    return reply(r.body, r.status);
  } catch (err) {
    console.error(err);
    return reply({ error: { code: "internal_error", message: "Something went wrong. Try again." } }, 500);
  }
}

export { handle as GET, handle as POST, handle as DELETE };
