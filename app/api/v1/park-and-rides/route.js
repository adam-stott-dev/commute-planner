// Metrolink park and ride sites the journey planner considers.
import { apiRoute, apiJson, OPTIONS } from "@/lib/server/api.js";
import { parkAndRides } from "@/lib/server/core.js";

export { OPTIONS };
export const GET = apiRoute(() => {
  const sites = parkAndRides();
  return apiJson({ count: sites.length, parkAndRides: sites }, { cacheSeconds: 3600 });
});
