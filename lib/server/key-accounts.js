// Self-serve API keys for the docs site (/docs/api-keys). People sign in with the same magic link as the app; the
// server checks their session and does the database work with the service role, so the key tables stay closed to
// browsers. How many keys someone can have comes from api_accounts (1 unless an admin raises it).
// No Next.js imports, so it's testable.
import { createClient } from "@supabase/supabase-js";
import { keyStoreConfig } from "./api-keys.js";

let admin;
function adminClient() {
  const cfg = keyStoreConfig();
  admin ||= createClient(cfg.url, cfg.key, { auth: { persistSession: false, autoRefreshToken: false } });
  return admin;
}

const fail = (status, message) => ({ status, body: { error: { code: status === 401 ? "signed_out" : "invalid_request", message } } });
const ok = (body, status = 200) => ({ status, body });

const KEY_FIELDS = ["id", "name", "key_prefix", "per_minute", "per_day", "tomtom_per_minute", "tomtom_per_day", "created_at", "last_used_at", "today", "tomtom_today", "last_30_days"];
// kind: "api" for keys made here, "mcp" for AI assistants connected by signing in (migration 0004; rows from before
// it count as "api"). Selected with * so the page still works before 0004 is run.
const pick = (row) => ({ ...Object.fromEntries(KEY_FIELDS.map((f) => [f, row[f]])), kind: row.kind ?? "api" });

// Handles one request from the keys page for the signed-in `user` (null when signed out). `db` is injectable for tests.
export async function handleKeyRequest({ method, user, body, id }, db = adminClient()) {
  if (!user) return fail(401, "Sign in first.");

  if (method === "GET") {
    const [{ data: keys, error }, { data: acct }] = await Promise.all([
      db.from("api_key_usage").select("*").eq("user_id", user.id).is("revoked_at", null),
      db.from("api_accounts").select("max_keys").eq("user_id", user.id).maybeSingle(),
    ]);
    if (error) throw new Error(error.message);
    return ok({ email: user.email, maxKeys: acct?.max_keys ?? 1, keys: (keys ?? []).map(pick) });
  }
  if (method === "POST") {
    const name = String(body?.name || "").trim().slice(0, 80);
    if (!name) return fail(400, "Give the key a name, such as the app that will use it.");
    const { data: key, error } = await db.rpc("create_api_key", { p_name: name, p_user_id: user.id });
    if (error?.message.includes("key_limit")) {
      return fail(400, `${error.message.replace(/^key_limit:\s*/, "").replace(/^./, (c) => c.toUpperCase())}. Revoke one first, or ask for more.`);
    }
    if (error) throw new Error(error.message);
    return ok({ key }, 201);
  }
  if (method === "DELETE") {
    if (!id) return fail(400, "Which key?");
    const { data, error } = await db.from("api_keys").update({ revoked_at: new Date().toISOString() })
      .eq("id", id).eq("user_id", user.id).is("revoked_at", null).select("id");
    if (error) throw new Error(error.message);
    if (!data?.length) return fail(404, "That key wasn't found.");
    return ok({ revoked: true });
  }
  return fail(400, "Not supported.");
}
