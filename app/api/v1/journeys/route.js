// Ranked ways to get from one point to another in Greater Manchester: every park and ride plus driving all the way,
// on estimated drive times and the tram timetable (no live traffic, so it costs no TomTom quota).
// Used by other apps (API key) and by the app's "Add route" step (signed in).
import { apiRoute, apiJson, apiError, floatParam, pointParam, timeParam, OPTIONS } from "@/lib/server/api.js";
import { apiJourneys, nextLeave } from "@/lib/server/core.js";
import { londonDate } from "@/lib/engine/journey.js";
import { londonParts, fromHHMM } from "@/lib/engine/time.js";
import { inArea } from "@/lib/engine/geo.js";
import { COSTS } from "@/lib/engine/config.js";
import { formatLocalIso } from "@/lib/metrolink/time.js";

export { OPTIONS };
export const GET = apiRoute(async (request, ctx, caller) => {
  const params = new URL(request.url).searchParams;
  const from = pointParam(params.get("from")), to = pointParam(params.get("to"));
  if (!from || !to) return apiError(400, "invalid_parameter", "`from` and `to` are required as `lat,lon`, e.g. 53.4794,-2.2453.");
  if (!inArea(from) || !inArea(to)) return apiError(400, "outside_area", "`from` and `to` must both be in Greater Manchester.");

  // Either an exact time (`at`), or a usual leave time (`leave`, HH:MM) on some weekdays (`days`, 1 = Monday).
  const leave = params.get("leave");
  let at;
  if (leave) {
    const days = (params.get("days") || "1,2,3,4,5").split(",").map(Number);
    if (!/^\d{2}:\d{2}$/.test(leave) || !days.every((d) => Number.isInteger(d) && d >= 1 && d <= 7))
      return apiError(400, "invalid_parameter", "`leave` must be HH:MM and `days` ISO weekdays, e.g. leave=07:30&days=1,2,3,4,5.");
    at = nextLeave(leave, days, new Date());
  } else {
    at = timeParam(params.get("at"));
    if (!at) return apiError(400, "invalid_parameter", "`at` must be an ISO 8601 date-time, e.g. 2026-10-19T07:30:00+01:00.");
  }
  // Optional trip home: leave the destination at `return` (HH:MM) the same day, back to the car and home.
  const ret = params.get("return");
  let backAt;
  if (ret) {
    if (!/^\d{2}:\d{2}$/.test(ret)) return apiError(400, "invalid_parameter", "`return` must be HH:MM, e.g. return=17:30.");
    const p = londonParts(at);
    backAt = londonDate(p.date, fromHHMM(ret));
    if (backAt <= at) backAt = new Date(backAt.getTime() + 86400000); // a night shift: home the next day
  }
  const parking = floatParam(params.get("parking")) ?? 0;
  if (parking === null || parking < 0) return apiError(400, "invalid_parameter", "`parking` must be a cost in pounds, 0 or more.");
  const mpg = floatParam(params.get("mpg")) ?? (Number(caller.profile?.mpg) || COSTS.defaultMpg);
  if (mpg === null || mpg <= 0 || mpg >= 200) return apiError(400, "invalid_parameter", "`mpg` must be more than 0 and under 200.");
  return apiJson(
    { from, to, leaveAt: formatLocalIso(at), ...(backAt && { returnAt: formatLocalIso(backAt) }), estimated: true, options: apiJourneys({ from, to, at, parkingCost: parking, mpg, backAt }) },
    // A fixed time gives the same answer all day; "now" changes with the trams.
    { cacheSeconds: params.get("at") || leave ? 600 : 60 },
  );
});
