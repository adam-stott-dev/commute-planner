// Address search (TomTom), limited to Greater Manchester. API keys get the much lower TomTom limits; the app's
// signed-in people use it for home and destination search. Answers are kept for a day, here and in the browser,
// so a repeated search costs no TomTom request.
import { apiRoute, apiJson, OPTIONS } from "@/lib/server/api.js";
import { tomtomKey } from "@/lib/server/http.js";
import { geocode } from "@/lib/engine/tomtom.js";

const DAY = 86400000;
const recent = new Map(); // query -> { at, results }

export { OPTIONS };
export const GET = apiRoute(async (request) => {
  const q = new URL(request.url).searchParams.get("q")?.trim().slice(0, 120);
  if (!q || q.length < 3) return apiJson({ results: [] });
  const k = q.toLowerCase().replace(/\s+/g, " ");
  const hit = recent.get(k);
  if (hit && Date.now() - hit.at < DAY) return apiJson({ results: hit.results }, { cacheSeconds: 86400 });
  const results = await geocode(q, tomtomKey());
  recent.set(k, { at: Date.now(), results });
  if (recent.size > 2000) recent.delete(recent.keys().next().value);
  return apiJson({ results }, { cacheSeconds: 86400 });
}, { tomtom: true });
