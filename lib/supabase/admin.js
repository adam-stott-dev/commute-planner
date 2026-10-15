import { createClient } from "@supabase/supabase-js";
import { SUPABASE_URL } from "./env.js";

// Service-role client for the background job: bypasses row level security. Server only.
export function supabaseAdmin() {
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set");
  return createClient(SUPABASE_URL, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
