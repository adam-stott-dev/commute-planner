// Live TomTom times for the signed-in person's automatic routes, requested by the dashboard when it opens and once a
// minute while it's in focus. A route checked in the last minute isn't checked again, and a TomTom answer under a
// minute old is shared between people on the same route (lib/server/core.js).
// In no-database mode the browser sends its routes and stores the readings this returns.
import { apiRoute, apiJson, apiError, body, OPTIONS } from "@/lib/server/api.js";
import { tomtomKey } from "@/lib/server/http.js";
import { liveJourneys, readingRow, hasHome, routeName, cleanProfile, cleanRoutes, LOCAL_MAX_ROUTES } from "@/lib/server/core.js";
import { supabaseAdmin } from "@/lib/supabase/admin.js";
import { EXTRAS } from "@/lib/engine/config.js";

export const maxDuration = 60;

async function checkLocal(request) {
  const b = await body(request);
  const profile = cleanProfile(b.profile);
  if (!hasHome(profile)) return apiError(400, "no_home", "Add your home address first.");
  const todo = cleanRoutes(b.routes).filter((r) => r.active).slice(0, LOCAL_MAX_ROUTES);
  if (!todo.length) return apiJson({ checked: 0, rows: [], note: "No routes to check. Turn one on in Edit." });
  const now = new Date();
  const journeys = await liveJourneys(todo.map((route) => ({ route, profile })), now, tomtomKey());
  return apiJson({ checked: todo.length, rows: todo.map((r, i) => readingRow(r, now, journeys[i])), failed: todo.filter((r, i) => journeys[i].error).map(routeName) });
}

export { OPTIONS };
export const POST = apiRoute(async (request, ctx, { local, supabase, profile }) => {
  if (local) return checkLocal(request);
  if (!hasHome(profile)) return apiError(400, "no_home", "Add your home address first.");
  const { data: routes } = await supabase.from("routes").select("*").eq("active", true);
  if (!routes?.length) return apiJson({ checked: 0, note: "Only automatic routes are checked live. Turn one on in Edit." });
  const now = new Date();
  const since = new Date(now.getTime() - EXTRAS.liveReuseSecs * 1000).toISOString();
  const { data: recent } = await supabase.from("readings").select("route_id").in("route_id", routes.map((r) => r.id)).gte("taken_at", since).not("flags", "like", "%e%");
  const fresh = new Set((recent || []).map((r) => r.route_id));
  const todo = routes.filter((r) => !fresh.has(r.id));
  if (!todo.length) return apiJson({ checked: 0 });
  const journeys = await liveJourneys(todo.map((route) => ({ route, profile })), now, tomtomKey());
  const rows = todo.map((r, i) => readingRow(r, now, journeys[i]));
  const { error } = await supabaseAdmin().from("readings").upsert(rows, { onConflict: "route_id,local_date,slot" });
  if (error) throw new Error(error.message);
  return apiJson({ checked: todo.length, failed: todo.filter((r, i) => journeys[i].error).map(routeName) });
}, { auth: "user" });
