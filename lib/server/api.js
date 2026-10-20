// Wrapper for every /api/v1 route: CORS, who's calling, rate limits, caching and one error shape:
//   { "error": { "code": "stop_not_found", "message": "..." } }
// Who can call a route (`auth`):
//   "either" (default)  an API key, or a signed-in person using the app itself (session cookie, same-origin request)
//   "user"              only a signed-in person using the app (/api/v1/me: their own data; keys can't reach it)
//   "public"            anyone
// Signed-in people can't use the API from anywhere but the app: other callers need a key, with its own limits.
// `tomtom: true` marks routes that call TomTom, where keys get much lower limits.
// Without Supabase (no-database mode) there are no accounts, so the app's own requests are let through unsigned.
import { checkApiKey, keyStoreConfig } from "./api-keys.js";

export const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "X-API-Key, Content-Type",
  "Access-Control-Expose-Headers": "X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, X-RateLimit-Limit-Day, X-RateLimit-Remaining-Day, Retry-After",
  "Access-Control-Max-Age": "86400",
};

export const apiError = (status, code, message, headers = {}) =>
  Response.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store", ...CORS_HEADERS, ...headers } });

// Caching:
//   cacheSeconds   the caller's browser may reuse the answer this long (private: answers can depend on the caller)
//   shared         also lets Vercel's CDN keep it; only for "public" routes, since the CDN doesn't check keys or sign-in
export function apiJson(data, { cacheSeconds = 0, shared = false, status = 200 } = {}) {
  const cache = cacheSeconds <= 0 ? "no-store"
    : shared ? `public, max-age=${cacheSeconds}, s-maxage=${cacheSeconds}, stale-while-revalidate=${cacheSeconds}`
    : `private, max-age=${cacheSeconds}`;
  return Response.json(data, { status, headers: { "Cache-Control": cache } });
}

export const OPTIONS = () => new Response(null, { status: 204, headers: CORS_HEADERS });

const signedIn = async (request) => (await import("./user.js")).resolveUser(request);

// Is this the app's own page calling? Browsers send Sec-Fetch-Site (and Origin on POSTs); scripts elsewhere don't
// get a signed-in person's cookie, and a browser on another site gets `cross-site`.
export function fromApp(request) {
  const site = request.headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  const origin = request.headers.get("origin");
  try { return !!origin && new URL(origin).host === request.headers.get("host"); } catch { return false; }
}

// Wraps a route handler, which gets (request, ctx, caller). caller is { key: true } for an API key, or
// { user, supabase, profile, local } for a signed-in person (local = no-database mode, user is null).
export function apiRoute(handler, { auth = "either", tomtom = false, isPublic = false, check = checkApiKey, resolveUser = signedIn } = {}) {
  if (isPublic) auth = "public";
  return async (request, ctx) => {
    let headers = {}, caller = {};
    const url = new URL(request.url);
    const key = request.headers.get("x-api-key") ?? url.searchParams.get("api_key");
    try {
      if (auth === "user" || (auth === "either" && !key && fromApp(request))) {
        if (!fromApp(request)) return apiError(403, "app_only", "These endpoints are for the Commuter app. Other apps can use the rest of the API with a key.");
        const who = await resolveUser(request);
        if (!who) return apiError(401, "signed_out", "Please sign in.");
        caller = who;
      } else if (auth === "either") {
        if (!keyStoreConfig()) {
          // Without the key store the API is open while developing and closed once deployed.
          if (process.env.NODE_ENV === "production") return apiError(503, "not_configured", "API keys aren't set up on this server yet.");
        } else {
          const r = await check(key, { tomtom });
          if (r.limit != null) {
            headers = { "X-RateLimit-Limit": String(r.limit), "X-RateLimit-Remaining": String(r.remaining), "X-RateLimit-Reset": String(Math.ceil(r.reset / 1000)) };
            if (r.dayLimit != null) Object.assign(headers, { "X-RateLimit-Limit-Day": String(r.dayLimit), "X-RateLimit-Remaining-Day": String(r.dayRemaining) });
          }
          if (!r.ok) return apiError(r.status, r.code, r.message, r.retryAfter ? { ...headers, "Retry-After": String(r.retryAfter) } : headers);
          caller = { key: true };
        }
      }
    } catch (err) {
      console.error(err);
      return apiError(503, "auth_unavailable", "Sign-in can't be checked right now. Try again shortly.");
    }
    let res;
    try {
      res = await handler(request, ctx, caller);
    } catch (err) {
      console.error(err);
      res = apiError(500, "internal_error", "Something went wrong on our side.");
    }
    for (const [k, v] of Object.entries({ ...CORS_HEADERS, ...headers })) res.headers.set(k, v);
    // Answers to the app depend on the session cookie, so shared caches must keep them apart.
    if (caller.user || caller.local) res.headers.set("Vary", "Cookie");
    return res;
  };
}

// The request's JSON body, or {} if it has none or it isn't JSON.
export const body = (request) => request.json().catch(() => ({}));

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
