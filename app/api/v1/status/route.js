// Public health check (no API key): timetable versions for both halves of the API. Cached by the CDN for 5 minutes.
import { apiRoute, apiJson, OPTIONS } from "@/lib/server/api.js";
import { withTimetable } from "@/lib/metrolink/respond.js";
import { timetableInfo } from "@/lib/engine/tram.js";

export { OPTIONS };
export const GET = apiRoute(() => withTimetable((tt) => apiJson({
  status: "ok",
  realtime: false,
  timetable: {
    generatedAt: tt.data.generatedAt,
    feedVersion: tt.data.feedInfo.version,
    validFrom: tt.data.feedInfo.start,
    validTo: tt.data.feedInfo.end,
    stops: tt.data.stops.length,
    routes: tt.data.routes.length,
    trips: tt.data.trips.length,
  },
  journeyTimetable: timetableInfo,
}, { cacheSeconds: 300, shared: true })), { isPublic: true });
