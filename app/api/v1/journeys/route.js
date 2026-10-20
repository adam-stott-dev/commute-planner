// Ranked ways to get from one point to another in Greater Manchester: every park and ride plus driving all the way,
// on estimated drive times and the tram timetable (no live traffic, so it costs no TomTom quota).
import { apiRoute, apiJson, apiError, floatParam, pointParam, timeParam, OPTIONS } from "@/lib/server/api.js";
import { apiJourneys } from "@/lib/server/core.js";
import { inArea } from "@/lib/engine/geo.js";
import { COSTS } from "@/lib/engine/config.js";
import { formatLocalIso } from "@/lib/metrolink/time.js";

export { OPTIONS };
export const GET = apiRoute(async (request) => {
  const params = new URL(request.url).searchParams;
  const from = pointParam(params.get("from")), to = pointParam(params.get("to"));
  if (!from || !to) return apiError(400, "invalid_parameter", "`from` and `to` are required as `lat,lon`, e.g. 53.4794,-2.2453.");
  if (!inArea(from) || !inArea(to)) return apiError(400, "outside_area", "`from` and `to` must both be in Greater Manchester.");
  const at = timeParam(params.get("at"));
  if (!at) return apiError(400, "invalid_parameter", "`at` must be an ISO 8601 date-time, e.g. 2026-10-19T07:30:00+01:00.");
  const parking = floatParam(params.get("parking")) ?? 0;
  if (parking === null || parking < 0) return apiError(400, "invalid_parameter", "`parking` must be a cost in pounds, 0 or more.");
  const mpg = floatParam(params.get("mpg")) ?? COSTS.defaultMpg;
  if (mpg === null || mpg <= 0 || mpg >= 200) return apiError(400, "invalid_parameter", "`mpg` must be more than 0 and under 200.");
  return apiJson({
    from, to, leaveAt: formatLocalIso(at), estimated: true,
    options: apiJourneys({ from, to, at, parkingCost: parking, mpg }),
  });
});
