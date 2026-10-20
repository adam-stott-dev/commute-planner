// One Metrolink stop with its platforms and lines.
import { apiRoute, apiJson, apiError, OPTIONS } from "@/lib/server/api.js";
import { withTimetable } from "@/lib/metrolink/respond.js";

export { OPTIONS };
export const GET = apiRoute(async (request, ctx) => {
  const { stop: stopId } = await ctx.params;
  return withTimetable((tt) => {
    const stop = tt.findStop(decodeURIComponent(stopId));
    if (!stop) return apiError(404, "stop_not_found", `No Metrolink stop matches "${stopId}".`);
    return apiJson({
      ...tt.stopSummary(stop),
      platforms: stop.platforms.map((p) => ({ id: p.gtfsId, name: p.name, code: p.code, lat: p.lat, lon: p.lon })),
    }, { cacheSeconds: 3600 });
  });
});
