// Address search (TomTom), limited to Greater Manchester. Signed-in users only, to protect the quota.
import { withUser, json, tomtomKey } from "@/lib/server/http.js";
import { geocode } from "@/lib/engine/tomtom.js";

export const GET = withUser(async ({ request }) => {
  const q = new URL(request.url).searchParams.get("q")?.trim();
  if (!q || q.length < 3) return json({ results: [] });
  return json({ results: await geocode(q.slice(0, 120), tomtomKey()) });
});
