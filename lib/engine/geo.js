import { AREA, EXTRAS } from "./config.js";

export function straightKm(a, b) {
  const dy = (a.lat - b.lat) * 111.2;
  const dx = (a.lon - b.lon) * 111.2 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(dx, dy);
}
export const walkMins = (km) => Math.max(1, Math.round((km * EXTRAS.walkDetour * 60) / EXTRAS.walkKmh));
export const inArea = (p) => p.lat >= AREA.minLat && p.lat <= AREA.maxLat && p.lon >= AREA.minLon && p.lon <= AREA.maxLon;
