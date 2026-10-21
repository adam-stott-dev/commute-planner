// Change (PATCH) or delete (DELETE) one of the signed-in person's routes.
import { apiRoute, apiJson, apiError, body, OPTIONS } from "@/lib/server/api.js";
import { routePatch } from "@/lib/server/core.js";

// The database reports the plan limit as "route_limit: ...".
const routeError = (e) => (String(e.message).includes("route_limit") ? apiError(400, "route_limit", e.message) : apiError(400, "invalid_parameter", e.message));

export { OPTIONS };
export const PATCH = apiRoute(async (request, ctx, { local, supabase }) => {
  if (local) return apiError(400, "no_database", "No database: routes are kept in this browser.");
  const { id } = await ctx.params;
  const patch = routePatch(await body(request));
  if (!patch) return apiError(400, "invalid_parameter", "Leave times must be HH:MM and days ISO weekdays (1 = Monday).");
  let { data, error } = await supabase.from("routes").update(patch).eq("id", id).select("id");
  // Before migrations 0003 and 0004 there are no paused_by_user and dest_nickname columns: save the rest.
  for (const col of ["paused_by_user", "dest_nickname"]) {
    if (!error || !String(error.message).includes(col)) continue;
    delete patch[col];
    if (!Object.keys(patch).length) return apiError(400, "not_available", "Nicknames aren't set up on this server yet.");
    ({ data, error } = await supabase.from("routes").update(patch).eq("id", id).select("id"));
  }
  if (error) return routeError(error);
  if (!data.length) return apiError(404, "route_not_found", "Route not found.");
  return apiJson({ saved: true });
}, { auth: "user" });

export const DELETE = apiRoute(async (request, ctx, { local, supabase }) => {
  if (local) return apiError(400, "no_database", "No database: routes are kept in this browser.");
  const { id } = await ctx.params;
  const { data, error } = await supabase.from("routes").delete().eq("id", id).select("id");
  if (error) throw new Error(error.message);
  if (!data.length) return apiError(404, "route_not_found", "Route not found.");
  return apiJson({ deleted: true });
}, { auth: "user" });
