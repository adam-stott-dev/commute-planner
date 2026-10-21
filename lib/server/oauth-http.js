// Shared bits for the OAuth routes. MCP clients that run in a browser call discovery, registration and the token
// endpoint cross-origin, so those allow any origin (they never use cookies).
import { keyStoreConfig } from "./api-keys.js";

export const OAUTH_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, MCP-Protocol-Version",
  "Access-Control-Max-Age": "86400",
};

export const oauthJson = (body, status = 200) =>
  Response.json(body, { status, headers: { ...OAUTH_CORS, "Cache-Control": "no-store", Pragma: "no-cache" } });

// Sign-in for assistants needs the key store (tokens are api_keys rows).
export const oauthReady = () => !!keyStoreConfig();
export const notReady = () => oauthJson({ error: "temporarily_unavailable", error_description: "Sign-in for AI assistants isn't set up on this server yet." }, 503);

// Form-encoded (the OAuth standard) or JSON.
export async function formBody(request) {
  const type = request.headers.get("content-type") || "";
  if (type.includes("application/json")) return request.json().catch(() => ({}));
  const text = await request.text().catch(() => "");
  return Object.fromEntries(new URLSearchParams(text));
}
