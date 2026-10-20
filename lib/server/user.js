// The signed-in person calling a /api/v1 route from the app: the same Supabase magic-link session (cookie) the app
// and the docs' API keys page share. Row level security applies. In no-database mode there are no accounts:
// everyone is anonymous and the routes read the browser's own data from the request instead. A deployed build
// without Supabase has no way to sign in, so nobody gets through.
import { currentUser } from "../supabase/server.js";
import { HAS_DB, LOCAL_MODE } from "../supabase/env.js";

export async function resolveUser() {
  if (LOCAL_MODE) return { local: true, user: null, supabase: null, profile: null };
  if (!HAS_DB) return null;
  const { supabase, user } = await currentUser();
  if (!user) return null;
  const { data: profile, error } = await supabase.from("profiles").select("*").eq("user_id", user.id).maybeSingle();
  if (error) throw new Error(error.message);
  return { local: false, user, supabase, profile };
}
