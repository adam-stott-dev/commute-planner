// Best time to leave for one route, from the last 4 weeks of live readings.
// GET reads the signed-in user's readings; POST (no-database mode) uses the readings the browser kept.
import { withUser, json, LOCAL } from "@/lib/server/http.js";
import { history, cleanRoutes } from "@/lib/server/core.js";

export const GET = withUser(async ({ request, supabase }) => {
  if (LOCAL) return json({ error: "No database: POST the browser's readings instead" }, 400);
  const id = new URL(request.url).searchParams.get("route");
  const { data: route } = await supabase.from("routes").select("*").eq("id", id).maybeSingle();
  if (!route) return json({ error: "Route not found" }, 404);
  const since = new Date(Date.now() - 28 * 86400000).toISOString();
  const { data: readings, error } = await supabase.from("readings").select("local_date, slot, total_mins, flags")
    .eq("route_id", id).gte("taken_at", since).limit(5000);
  if (error) return json({ error: error.message }, 500);
  return json(history(readings, route));
});

export const POST = withUser(async ({ request }) => {
  if (!LOCAL) return json({ error: "Not available" }, 405);
  const b = await request.json().catch(() => ({}));
  const [route] = cleanRoutes([b.route]);
  if (!route) return json({ error: "Route not found" }, 404);
  const since = Date.now() - 28 * 86400000;
  const readings = (Array.isArray(b.readings) ? b.readings : []).slice(-5000)
    .filter((r) => r && r.route_id === route.id && Date.parse(r.taken_at) >= since)
    .map((r) => ({ local_date: String(r.local_date), slot: String(r.slot), total_mins: Number.isFinite(r.total_mins) ? r.total_mins : null, flags: String(r.flags || "") }));
  return json(history(readings, route));
});
