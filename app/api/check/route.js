// "Check now": live TomTom times for the user's automatic routes. Each route is checked at most every few minutes.
import { withUser, json, tomtomKey } from "@/lib/server/http.js";
import { liveJourneys, readingRow, hasHome, routeName } from "@/lib/server/core.js";
import { supabaseAdmin } from "@/lib/supabase/admin.js";
import { EXTRAS } from "@/lib/engine/config.js";

export const maxDuration = 60;

export const POST = withUser(async ({ supabase, profile }) => {
  if (!hasHome(profile)) return json({ error: "Add your home address first" }, 400);
  const { data: routes } = await supabase.from("routes").select("*").eq("active", true);
  if (!routes?.length) return json({ checked: 0, note: "Only automatic routes are checked live. Turn one on in Edit." });
  const now = new Date();
  const since = new Date(now.getTime() - EXTRAS.manualCheckMins * 60000).toISOString();
  const { data: recent } = await supabase.from("readings").select("route_id").in("route_id", routes.map((r) => r.id)).gte("taken_at", since).not("flags", "like", "%e%");
  const fresh = new Set((recent || []).map((r) => r.route_id));
  const todo = routes.filter((r) => !fresh.has(r.id));
  if (!todo.length) return json({ checked: 0, note: `Checked in the last ${EXTRAS.manualCheckMins} minutes` });
  const journeys = await liveJourneys(todo.map((route) => ({ route, profile })), now, tomtomKey());
  const rows = todo.map((r, i) => readingRow(r, now, journeys[i]));
  const { error } = await supabaseAdmin().from("readings").upsert(rows, { onConflict: "route_id,local_date,slot" });
  if (error) return json({ error: error.message }, 500);
  return json({ checked: todo.length, failed: todo.filter((r, i) => journeys[i].error).map(routeName) });
});
