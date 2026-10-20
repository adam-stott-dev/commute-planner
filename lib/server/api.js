// Wrapper for the public API routes (/api/v1): CORS, API key check, rate limit headers and one error shape:
//   { "error": { "code": "stop_not_found", "message": "..." } }
// The app's own pages don't use these routes; they keep using /api/status, /api/check etc. with sign-in.
import { checkApiKey, keyStoreConfig } from "./api-keys.js";

export const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "X-API-Key, Content-Type",
  "Access-Control-Expose-Headers": "X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, Retry-After",
  "Access-Control-Max-Age": "86400",
};

export const apiError = (status, code, message, headers = {}) =>
  Response.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store", ...CORS_HEADERS, ...headers } });

// Responses only depend on the key for rate limiting, so a short private cache is safe.
export const apiJson = (data, { cacheSeconds = 0 } = {}) =>
  Response.json(data, { headers: { "Cache-Control": cacheSeconds > 0 ? `private, max-age=${cacheSeconds}` : "no-store" } });

export const OPTIONS = () => new Response(null, { status: 204, headers: CORS_HEADERS });

// Wraps a route handler. `isPublic` routes (status, the spec) skip the key check.
export function apiRoute(handler, { isPublic = false, check = checkApiKey } = {}) {
  return async (request, ctx) => {
    let headers = {};
    if (!isPublic) {
      if (!keyStoreConfig()) {
        // Without the key store the API is open while developing and closed once deployed.
        if (process.env.NODE_ENV === "production") return apiError(503, "not_configured", "API keys aren't set up on this server yet.");
      } else {
        const url = new URL(request.url);
        const r = await check(request.headers.get("x-api-key") ?? url.searchParams.get("api_key"));
        if (r.limit != null) {
          headers = { "X-RateLimit-Limit": String(r.limit), "X-RateLimit-Remaining": String(r.remaining), "X-RateLimit-Reset": String(Math.ceil(r.reset / 1000)) };
        }
        if (!r.ok) return apiError(r.status, r.code, r.message, r.retryAfter ? { ...headers, "Retry-After": String(r.retryAfter) } : headers);
      }
    }
    let res;
    try {
      res = await handler(request, ctx);
    } catch (err) {
      console.error(err);
      res = apiError(500, "internal_error", "Something went wrong on our side.");
    }
    for (const [k, v] of Object.entries({ ...CORS_HEADERS, ...headers })) res.headers.set(k, v);
    return res;
  };
}

// Query parameter helpers: null means invalid, undefined means not given.
export function intParam(value, fallback, min, max) {
  if (value === null || value === "") return fallback;
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

export function floatParam(value) {
  if (value === null || value === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

// "53.48,-2.24" -> { lat, lon }
export function pointParam(value) {
  if (!value) return undefined;
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(value);
  return m ? { lat: Number(m[1]), lon: Number(m[2]) } : null;
}

// ISO 8601 date-time, or now.
export function timeParam(value, now = new Date()) {
  if (!value) return now;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}
