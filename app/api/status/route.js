// Everything the dashboard needs: profile, routes, and for each route the latest live reading
// (if taken in the last 10 minutes) or an estimate for leaving now.
// GET reads the signed-in user's data; POST (no-database mode) uses the profile, routes and readings the browser sends.
import { withUser, json, LOCAL } from "@/lib/server/http.js";
import { maxRoutes, info, dashboard, cleanProfile, cleanRoutes, LOCAL_MAX_ROUTES } from "@/lib/server/core.js";

export const GET = withUser(async ({ supabase, user, profile }) => {
  if (LOCAL) return json({ error: "No database: POST the browser's data instead" }, 400);
  const { data: routes, error } = await supabase.from("routes").select("*").order("created_at");
  if (error) return json({ error: error.message }, 500);
  const now = new Date();
  const since = new Date(now.getTime() - 10 * 60000).toISOString();
  const ids = routes.map((r) => r.id);
  const { data: recent } = ids.length
    ? await supabase.from("readings").select("route_id, taken_at, detail, flags").in("route_id", ids).gte("taken_at", since).order("taken_at", { ascending: false })
    : { data: [] };
  return json({
    email: user.email,
    profile: profile && { home_label: profile.home_label, home_lat: profile.home_lat, home_lon: profile.home_lon, mpg: profile.mpg, plan: profile.plan },
    maxRoutes: maxRoutes(profile),
    ...info(),
    routes: dashboard({ routes, profile, recent, now }),
  });
});

export const POST = withUser(async ({ request }) => {
  if (!LOCAL) return json({ error: "Not available" }, 405);
  const b = await request.json().catch(() => ({}));
  const profile = cleanProfile(b.profile), routes = cleanRoutes(b.routes);
  const now = new Date(), since = now.getTime() - 10 * 60000;
  const recent = (Array.isArray(b.recent) ? b.recent : [])
    .filter((r) => r && typeof r.route_id === "string" && Date.parse(r.taken_at) >= since && r.detail && typeof r.detail === "object")
    .sort((a, c) => Date.parse(c.taken_at) - Date.parse(a.taken_at));
  return json({ local: true, profile, maxRoutes: LOCAL_MAX_ROUTES, ...info(), routes: dashboard({ routes, profile, recent, now }) });
});
