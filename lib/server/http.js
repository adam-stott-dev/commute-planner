import { currentUser } from "../supabase/server.js";
import { HAS_DB } from "../supabase/env.js";

export const LOCAL = !HAS_DB;

export const json = (data, status = 200, headers = {}) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store", ...headers } });

async function run(fn, ctx) {
  try { return await fn(ctx); }
  catch (e) { console.error(e); return json({ error: e.message || "Something went wrong" }, 500); }
}

// Runs a handler for a signed-in user, with their profile loaded. In no-database mode there are no accounts:
// the handler gets user, profile and supabase as null and reads the browser's data from the request instead.
export function withUser(fn) {
  return async (request) => {
    if (LOCAL) return run(fn, { request, supabase: null, user: null, profile: null });
    const { supabase, user } = await currentUser();
    if (!user) return json({ error: "Please sign in" }, 401);
    const { data: profile, error } = await supabase.from("profiles").select("*").eq("user_id", user.id).maybeSingle();
    if (error) return json({ error: error.message }, 500);
    return run(fn, { request, supabase, user, profile });
  };
}

export const tomtomKey = () => {
  const k = process.env.TOMTOM_API_KEY;
  if (!k) throw new Error("TOMTOM_API_KEY is not set");
  return k;
};
