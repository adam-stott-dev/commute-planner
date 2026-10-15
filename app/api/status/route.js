// Everything the dashboard needs: profile, routes, and for each route the latest live reading
// (if taken in the last 10 minutes) or an estimate for leaving now.
import { withUser, json } from "@/lib/server/http.js";
import { estimateNow, routeName, maxRoutes, hasHome, compact, info } from "@/lib/server/core.js";

export const GET = withUser(async ({ supabase, user, profile }) => {
  const { data: routes, error } = await supabase.from("routes").select("*").order("created_at");
  if (error) return json({ error: error.message }, 500);
  const now = new Date();
  const since = new Date(now.getTime() - 10 * 60000).toISOString();
  const ids = routes.map((r) => r.id);
  const { data: recent } = ids.length
    ? await supabase.from("readings").select("route_id, taken_at, detail, flags").in("route_id", ids).gte("taken_at", since).order("taken_at", { ascending: false })
    : { data: [] };
  const latest = new Map();
  for (const r of recent || []) if (!latest.has(r.route_id) && !r.flags.includes("e")) latest.set(r.route_id, r);
  return json({
    email: user.email,
    profile: profile && { home_label: profile.home_label, home_lat: profile.home_lat, home_lon: profile.home_lon, mpg: profile.mpg, plan: profile.plan },
    maxRoutes: maxRoutes(profile),
    ...info(),
    routes: routes.map((r) => {
      const live = latest.get(r.id);
      return {
        route: r, name: routeName(r),
        journey: live ? live.detail : hasHome(profile) ? compact(estimateNow(r, profile, now)) : null,
        live: !!live, takenAt: live?.taken_at || now.toISOString(),
      };
    }),
  });
});
