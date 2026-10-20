// API keys for the public API (/api/v1), stored in Supabase (supabase/migrations/0002_api_keys.sql).
// Only a SHA-256 hash of each key is stored. Every request calls `use_api_key`, which checks the key, applies its
// limits (a minute and a day, and much lower ones for endpoints that call TomTom) and counts the request.
// No Next.js imports, so it's testable.
import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

export const hashKey = (key) => createHash("sha256").update(key).digest("hex");

export function keyStoreConfig(env = process.env) {
  const url = env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? { url, key } : null;
}

let client;
async function useKeyRpc(hash, tomtom) {
  const cfg = keyStoreConfig();
  client ||= createClient(cfg.url, cfg.key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.rpc("use_api_key", { p_hash: hash, p_tomtom: tomtom });
  if (error) throw new Error(error.message);
  return data;
}

// Keys that were valid recently, so a short Supabase outage doesn't take the API down for existing users.
const recentlyValid = new Map();
const GRACE_MS = 10 * 60000;

// Checks a key and counts the request. `tomtom` = the endpoint calls TomTom, so the key's TomTom limits apply.
// Returns one of:
//   { ok: true, limit, remaining, reset }       per-minute figures; reset = unix ms when the minute window ends
//   { ok: false, status, code, message, ... }
export async function checkApiKey(provided, { tomtom = false, rpc = useKeyRpc, now = Date.now() } = {}) {
  if (!provided) return { ok: false, status: 401, code: "missing_api_key", message: "Send your API key in the X-API-Key header." };
  const hash = hashKey(provided);
  let res;
  try {
    res = await rpc(hash, tomtom);
  } catch (err) {
    console.error("API key store unavailable", err);
    // A key that worked recently keeps working through a short outage, but never for TomTom endpoints, since
    // nothing would count those calls.
    const seen = recentlyValid.get(hash);
    if (!tomtom && seen && now - seen < GRACE_MS) return { ok: true, limit: null, remaining: null, reset: null };
    return { ok: false, status: 503, code: "key_store_unavailable", message: "API keys can't be checked right now. Try again shortly." };
  }
  if (!res) {
    recentlyValid.delete(hash);
    return { ok: false, status: 401, code: "invalid_api_key", message: "That API key is not recognised." };
  }
  recentlyValid.set(hash, now);
  if (recentlyValid.size > 5000) recentlyValid.clear();
  const reset = Date.parse(res.reset_at);
  const out = { limit: res.per_minute, remaining: Math.max(0, res.remaining), reset, dayLimit: res.per_day ?? null, dayRemaining: res.remaining_today ?? null };
  if (!res.allowed) {
    const what = tomtom ? "Requests that use live traffic or address search are" : "This key is";
    const message = res.limited_by === "day"
      ? `${what} limited to ${res.per_day} a day. The limit resets at midnight UK time.`
      : `${what} limited to ${res.per_minute} a minute.`;
    return { ok: false, status: 429, code: "rate_limited", message, ...out, retryAfter: Math.max(1, Math.ceil((reset - now) / 1000)) };
  }
  return { ok: true, ...out };
}
