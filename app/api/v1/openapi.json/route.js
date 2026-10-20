// The API spec (public).
import { apiRoute, apiJson, OPTIONS } from "@/lib/server/api.js";
import spec from "@/openapi.json";

export { OPTIONS };
export const GET = apiRoute(() => apiJson(spec, { cacheSeconds: 3600, shared: true }), { isPublic: true });
