// Best time to leave for one route, from the last 4 weeks of live readings.
import { withUser, json } from "@/lib/server/http.js";
import { history } from "@/lib/server/core.js";

export const GET = withUser(async ({ request, supabase }) => {
  const id = new URL(request.url).searchParams.get("route");
  const { data: route } = await supabase.from("routes").select("*").eq("id", id).maybeSingle();
  if (!route) return json({ error: "Route not found" }, 404);
  const since = new Date(Date.now() - 28 * 86400000).toISOString();
  const { data: readings, error } = await supabase.from("readings").select("local_date, slot, total_mins, flags")
    .eq("route_id", id).gte("taken_at", since).limit(5000);
  if (error) return json({ error: error.message }, 500);
  return json(history(readings, route));
});
