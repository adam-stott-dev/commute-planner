// List or search Metrolink stops, optionally nearest first.
import { apiRoute, apiJson, apiError, floatParam, intParam, OPTIONS } from "@/lib/server/api.js";
import { withTimetable } from "@/lib/metrolink/respond.js";

export { OPTIONS };
export const GET = apiRoute(async (request) => {
  const params = new URL(request.url).searchParams;
  const q = params.get("q")?.trim() || undefined;
  const lat = floatParam(params.get("lat")), lon = floatParam(params.get("lon"));
  const limit = intParam(params.get("limit"), 0, 1, 500);
  if (lat === null || lon === null) return apiError(400, "invalid_parameter", "`lat` and `lon` must be numbers.");
  if ((lat === undefined) !== (lon === undefined)) return apiError(400, "invalid_parameter", "`lat` and `lon` must be given together.");
  if (limit === null) return apiError(400, "invalid_parameter", "`limit` must be an integer from 1 to 500.");
  return withTimetable((tt) => {
    const stops = tt.listStops({ q, near: lat !== undefined ? { lat, lon } : undefined, limit: limit || undefined });
    return apiJson({ count: stops.length, stops }, { cacheSeconds: 3600 });
  });
});
