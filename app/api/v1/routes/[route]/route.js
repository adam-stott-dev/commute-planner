// One Metrolink line with its stops in order for each direction.
import { apiRoute, apiJson, apiError, OPTIONS } from "@/lib/server/api.js";
import { withTimetable } from "@/lib/metrolink/respond.js";

export { OPTIONS };
export const GET = apiRoute(async (request, ctx) => {
  const { route: routeId } = await ctx.params;
  return withTimetable((tt) => {
    const route = tt.findRoute(decodeURIComponent(routeId));
    if (!route) return apiError(404, "route_not_found", `No Metrolink route matches "${routeId}".`);
    return apiJson({ ...tt.routeSummary(route), patterns: tt.routePatterns(route) }, { cacheSeconds: 3600 });
  });
});
