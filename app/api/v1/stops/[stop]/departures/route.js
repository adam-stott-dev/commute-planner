// Next scheduled departures from a stop.
import { apiRoute, apiJson, apiError, intParam, timeParam, OPTIONS } from "@/lib/server/api.js";
import { withTimetable } from "@/lib/metrolink/respond.js";
import { formatLocalIso } from "@/lib/metrolink/time.js";

export { OPTIONS };
export const GET = apiRoute(async (request, ctx) => {
  const { stop: stopId } = await ctx.params;
  const params = new URL(request.url).searchParams;
  const limit = intParam(params.get("limit"), 10, 1, 100);
  if (limit === null) return apiError(400, "invalid_parameter", "`limit` must be an integer from 1 to 100.");
  const within = intParam(params.get("within"), 120, 1, 1440);
  if (within === null) return apiError(400, "invalid_parameter", "`within` must be minutes from 1 to 1440.");
  const from = timeParam(params.get("at"));
  if (!from) return apiError(400, "invalid_parameter", "`at` must be an ISO 8601 date-time, e.g. 2026-10-17T08:00:00+01:00.");

  return withTimetable((tt) => {
    const stop = tt.findStop(decodeURIComponent(stopId));
    if (!stop) return apiError(404, "stop_not_found", `No Metrolink stop matches "${stopId}".`);
    const routeParam = params.get("route");
    const route = routeParam ? tt.findRoute(routeParam) : undefined;
    if (routeParam && !route) return apiError(404, "route_not_found", `No Metrolink route matches "${routeParam}".`);
    return apiJson({
      stop: { id: stop.id, name: stop.name },
      from: formatLocalIso(from),
      realtime: false,
      departures: tt.departures(stop, { from, limit, route, withinMinutes: within }),
    }, { cacheSeconds: params.get("at") ? 3600 : 30 }); // "now" moves on; a fixed time doesn't
  });
});
