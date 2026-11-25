// The charts page: when traffic peaks on each of the signed-in person's routes, by leave time, weekday and morning,
// from the live readings already stored (never calls TomTom). ?weeks=4|8|12 (default 8). Cached in the browser for
// 2 minutes, since a new reading only lands every 5 minutes inside a leave window.
// GET reads the signed-in person's readings; POST (no-database mode) uses the routes and readings the browser kept.
import { apiRoute, apiJson, apiError, body, intParam, OPTIONS } from "@/lib/server/api.js";
import { insights, cleanRoutes, routeName, INSIGHT_WEEKS } from "@/lib/server/core.js";

const PAGE = 1000; // Supabase returns at most 1000 rows per request
const MAX_ROWS = 40000;
const weeksParam = (request) => {
  const w = intParam(new URL(request.url).searchParams.get("weeks"), 8, 1, 52);
  return INSIGHT_WEEKS.includes(w) ? w : null;
};
const answer = (routes, readings, weeks) => ({
  weeks,
  routes: routes.map((r) => ({
    id: r.id, name: routeName(r), mode: r.mode, dest_label: r.dest_label, dest_lat: r.dest_lat, dest_lon: r.dest_lon,
    leave_from: String(r.leave_from).slice(0, 5), leave_to: String(r.leave_to).slice(0, 5), days: r.days, active: r.active,
  })),
  insights: insights(readings, routes),
});

export { OPTIONS };
export const GET = apiRoute(async (request, ctx, { local, supabase }) => {
  if (local) return apiError(400, "no_database", "No database: POST the browser's readings instead.");
  const weeks = weeksParam(request);
  if (weeks == null) return apiError(400, "bad_weeks", `weeks must be one of ${INSIGHT_WEEKS.join(", ")}.`);
  const { data: routes, error } = await supabase.from("routes").select("*").order("created_at");
  if (error) throw new Error(error.message);
  const since = new Date(Date.now() - weeks * 7 * 86400000).toISOString();
  const readings = [];
  if (routes.length) {
    for (let start = 0; start < MAX_ROWS; start += PAGE) {
      const { data, error: e } = await supabase.from("readings")
        .select("route_id, local_date, slot, total_mins, drive_mins, delay_mins, flags")
        .in("route_id", routes.map((r) => r.id)).gte("taken_at", since)
        .order("id").range(start, start + PAGE - 1);
      if (e) throw new Error(e.message);
      readings.push(...data);
      if (data.length < PAGE) break;
    }
  }
  return apiJson(answer(routes, readings, weeks), { cacheSeconds: 120 });
}, { auth: "user" });

export const POST = apiRoute(async (request, ctx, { local }) => {
  if (!local) return apiError(405, "not_available", "Use GET: your readings are in your account.");
  const weeks = weeksParam(request);
  if (weeks == null) return apiError(400, "bad_weeks", `weeks must be one of ${INSIGHT_WEEKS.join(", ")}.`);
  const b = await body(request);
  const routes = cleanRoutes(b.routes), ids = new Set(routes.map((r) => r.id));
  const since = Date.now() - weeks * 7 * 86400000;
  const n = (x) => (Number.isFinite(x) ? x : null);
  const readings = (Array.isArray(b.readings) ? b.readings : []).slice(-MAX_ROWS)
    .filter((r) => r && ids.has(r.route_id) && Date.parse(r.taken_at) >= since)
    .map((r) => ({ route_id: r.route_id, local_date: String(r.local_date), slot: String(r.slot), total_mins: n(r.total_mins),
      drive_mins: n(r.drive_mins), delay_mins: n(r.delay_mins), flags: String(r.flags || "") }));
  return apiJson(answer(routes, readings, weeks));
}, { auth: "user" });
