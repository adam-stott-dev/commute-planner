import { currentUser } from "../supabase/server.js";

export const json = (data, status = 200, headers = {}) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store", ...headers } });

// Runs a handler for a signed-in user, with their profile loaded.
export function withUser(fn) {
  return async (request) => {
    const { supabase, user } = await currentUser();
    if (!user) return json({ error: "Please sign in" }, 401);
    const { data: profile, error } = await supabase.from("profiles").select("*").eq("user_id", user.id).maybeSingle();
    if (error) return json({ error: error.message }, 500);
    try { return await fn({ request, supabase, user, profile }); }
    catch (e) { console.error(e); return json({ error: e.message || "Something went wrong" }, 500); }
  };
}

export const tomtomKey = () => {
  const k = process.env.TOMTOM_API_KEY;
  if (!k) throw new Error("TOMTOM_API_KEY is not set");
  return k;
};
