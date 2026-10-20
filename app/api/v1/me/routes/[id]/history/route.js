// Best time to leave for one route, from the last 4 weeks of live readings. Cached in the browser for 2 minutes,
// since a new reading only lands every 5 minutes inside the leave window.
// GET reads the signed-in person's readings; POST (no-database mode) uses the readings the browser kept.
import { apiRoute, apiJson, apiError, body, OPTIONS } from "@/lib/server/api.js";
import { history, cleanRoutes } from "@/lib/server/core.js";

export { OPTIONS };
export const GET = apiRoute(async (request, ctx, { local, supabase }) => {
  if (local) return apiError(400, "no_database", "No database: POST the browser's readings instead.");
  const { id } = await ctx.params;
  const { data: route } = await supabase.from("routes").select("*").eq("id", id).maybeSingle();
  if (!route) return apiError(404, "route_not_found", "Route not found.");
  const since = new Date(Date.now() - 28 * 86400000).toISOString();
  const { data: readings, error } = await supabase.from("readings").select("local_date, slot, total_mins, flags")
    .eq("route_id", id).gte("taken_at", since).limit(5000);
  if (error) throw new Error(error.message);
  return apiJson(history(readings, route), { cacheSeconds: 120 });
}, { auth: "user" });

export const POST = apiRoute(async (request, ctx, { local }) => {
  if (!local) return apiError(405, "not_available", "Use GET: your readings are in your account.");
  const { id } = await ctx.params;
  const b = await body(request);
  const [route] = cleanRoutes([b.route]);
  if (!route || route.id !== id) return apiError(404, "route_not_found", "Route not found.");
  const since = Date.now() - 28 * 86400000;
  const readings = (Array.isArray(b.readings) ? b.readings : []).slice(-5000)
    .filter((r) => r && r.route_id === route.id && Date.parse(r.taken_at) >= since)
    .map((r) => ({ local_date: String(r.local_date), slot: String(r.slot), total_mins: Number.isFinite(r.total_mins) ? r.total_mins : null, flags: String(r.flags || "") }));
  return apiJson(history(readings, route));
}, { auth: "user" });
