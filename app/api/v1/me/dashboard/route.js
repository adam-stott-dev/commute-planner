// Everything the app's dashboard needs: profile, routes, and for each route the latest live reading
// (if taken in the last 10 minutes) or an estimate for leaving now. Never cached: it's the live view.
// GET reads the signed-in person's data and turns paused routes back on while the plan has room (routesToResume); POST (no-database mode) uses the profile, routes and readings the browser sends.
import { apiRoute, apiJson, apiError, body, OPTIONS } from "@/lib/server/api.js";
import { maxRoutes, info, dashboard, routesToResume, cleanProfile, cleanRoutes, LOCAL_MAX_ROUTES } from "@/lib/server/core.js";

export { OPTIONS };
export const GET = apiRoute(async (request, ctx, { local, supabase, user, profile }) => {
  if (local) return apiError(400, "no_database", "No database: POST the browser's data instead.");
  const { data: routes, error } = await supabase.from("routes").select("*").order("created_at");
  if (error) throw new Error(error.message);
  const now = new Date();
  const since = new Date(now.getTime() - 10 * 60000).toISOString();
  const ids = routes.map((r) => r.id);
  const { data: recent } = ids.length
    ? await supabase.from("readings").select("route_id, taken_at, detail, flags").in("route_id", ids).gte("taken_at", since).order("taken_at", { ascending: false })
    : { data: [] };
  const rows = dashboard({ routes, profile, recent, now });
  const resume = routesToResume(rows, maxRoutes(profile));
  if (resume.length) {
    const { error: e } = await supabase.from("routes").update({ active: true }).in("id", resume);
    if (e) console.error(e);
    else for (const x of rows) if (resume.includes(x.route.id)) x.route.active = true;
  }
  return apiJson({
    email: user.email,
    profile: profile && { home_label: profile.home_label, home_lat: profile.home_lat, home_lon: profile.home_lon, mpg: profile.mpg, plan: profile.plan },
    maxRoutes: maxRoutes(profile),
    ...info(),
    routes: rows,
  });
}, { auth: "user" });

export const POST = apiRoute(async (request, ctx, { local }) => {
  if (!local) return apiError(405, "not_available", "Use GET: your data is in your account.");
  const b = await body(request);
  const profile = cleanProfile(b.profile), routes = cleanRoutes(b.routes);
  const now = new Date(), since = now.getTime() - 10 * 60000;
  const recent = (Array.isArray(b.recent) ? b.recent : [])
    .filter((r) => r && typeof r.route_id === "string" && Date.parse(r.taken_at) >= since && r.detail && typeof r.detail === "object")
    .sort((a, c) => Date.parse(c.taken_at) - Date.parse(a.taken_at));
  return apiJson({ local: true, profile, maxRoutes: LOCAL_MAX_ROUTES, ...info(), routes: dashboard({ routes, profile, recent, now }) });
}, { auth: "user" });
