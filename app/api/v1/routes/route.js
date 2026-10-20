// All Metrolink lines.
import { apiRoute, apiJson, OPTIONS } from "@/lib/server/api.js";
import { withTimetable } from "@/lib/metrolink/respond.js";

export { OPTIONS };
export const GET = apiRoute(() => withTimetable((tt) => {
  const routes = tt.data.routes.map((r) => tt.routeSummary(r));
  return apiJson({ count: routes.length, routes }, { cacheSeconds: 3600 });
}));
