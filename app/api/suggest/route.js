// Route options from home to a destination, ranked on estimated drive times (no TomTom calls).
import { withUser, json, LOCAL } from "@/lib/server/http.js";
import { suggestions, hasHome, cleanProfile } from "@/lib/server/core.js";
import { inArea } from "@/lib/engine/geo.js";

export const POST = withUser(async ({ request, profile: saved }) => {
  const b = await request.json();
  const profile = LOCAL ? cleanProfile(b.profile) : saved;
  if (!hasHome(profile)) return json({ error: "Add your home address first" }, 400);
  const dest = { lat: Number(b.dest?.lat), lon: Number(b.dest?.lon) };
  if (!inArea(dest)) return json({ error: "Destinations need to be in Greater Manchester for now" }, 400);
  const days = Array.isArray(b.days) && b.days.length ? b.days.map(Number) : [1, 2, 3, 4, 5];
  return json(suggestions({ profile, dest, leaveFrom: b.leaveFrom || "07:30", days, parkingCost: Number(b.parkingCost) || 0, now: new Date() }));
});
