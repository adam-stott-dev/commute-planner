// Add routes for the signed-in person: POST { routes: [...] }. The plan's limit on automatic routes is enforced by
// the database and comes back as a `route_limit` error.
import { apiRoute, apiJson, apiError, body, OPTIONS } from "@/lib/server/api.js";
import { routeInput } from "@/lib/server/core.js";

// The database reports the plan limit as "route_limit: ...".
const routeError = (e) => (String(e.message).includes("route_limit") ? apiError(400, "route_limit", e.message) : apiError(400, "invalid_parameter", e.message));

export { OPTIONS };
export const POST = apiRoute(async (request, ctx, { local, supabase }) => {
  if (local) return apiError(400, "no_database", "No database: routes are kept in this browser.");
  const b = await body(request);
  const list = Array.isArray(b.routes) ? b.routes.slice(0, 20) : [];
  const rows = list.map(routeInput);
  if (!rows.length || rows.some((r) => !r)) return apiError(400, "invalid_parameter", "Each route needs a Greater Manchester destination, a mode, a leave window and days.");
  let { data, error } = await supabase.from("routes").insert(rows).select("id");
  // Before migration 0004 there's no dest_nickname column: save the routes without it.
  if (error && String(error.message).includes("dest_nickname")) {
    for (const r of rows) delete r.dest_nickname;
    ({ data, error } = await supabase.from("routes").insert(rows).select("id"));
  }
  if (error) return routeError(error);
  return apiJson({ ids: data.map((r) => r.id) }, { status: 201 });
}, { auth: "user" });
