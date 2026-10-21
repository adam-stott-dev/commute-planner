// OAuth 2.1 for the MCP server, so anyone can connect an AI assistant by pasting one URL and signing in with their
// email (the same magic link as the app). The assistant never sees an API key the person made: approving it mints a
// separate token (an `mcp` row in api_keys, migration 0004) with the account's usual limits, which the person can
// disconnect on the API keys page. Tokens don't expire; disconnecting revokes them.
//
// Flow (what MCP clients such as Claude, ChatGPT, Cursor and VS Code do on their own):
//   1. /api/mcp answers 401 with a pointer to /.well-known/oauth-protected-resource
//   2. the client reads /.well-known/oauth-authorization-server and registers at /api/oauth/register
//   3. the person signs in and approves on /oauth/authorize; the client gets a one-time code (PKCE S256 required)
//   4. the client swaps the code for a token at /api/oauth/token and sends it as `Authorization: Bearer`
//
// Client registration is stateless: the client id encodes the client's name and redirect URIs, so registering
// stores nothing. That's as safe as open registration with a table: anyone can register anything either way, and
// the approve page shows where the person is being sent back to.
// No Next.js imports, so it's testable.
import { createHash, randomBytes } from "node:crypto";

export const SCOPE = "mcp";
const CODE_TTL_MS = 5 * 60000;
const CLIENT_PREFIX = "cmc_";

const b64url = (buf) => Buffer.from(buf).toString("base64url");
export const sha256hex = (s) => createHash("sha256").update(s).digest("hex");
export const pkceChallenge = (verifier) => b64url(createHash("sha256").update(verifier).digest());

export const mcpResource = (origin) => `${origin}/api/mcp`;
export const resourceMetadataUrl = (origin) => `${origin}/.well-known/oauth-protected-resource/api/mcp`;

// RFC 9728
export const protectedResourceMetadata = (origin) => ({
  resource: mcpResource(origin),
  authorization_servers: [origin],
  scopes_supported: [SCOPE],
  bearer_methods_supported: ["header"],
  resource_name: "Commuter",
  resource_documentation: `${origin}/docs/mcp`,
});

// RFC 8414
export const authorizationServerMetadata = (origin) => ({
  issuer: origin,
  authorization_endpoint: `${origin}/oauth/authorize`,
  token_endpoint: `${origin}/api/oauth/token`,
  registration_endpoint: `${origin}/api/oauth/register`,
  scopes_supported: [SCOPE],
  response_types_supported: ["code"],
  response_modes_supported: ["query"],
  grant_types_supported: ["authorization_code"],
  token_endpoint_auth_methods_supported: ["none"],
  code_challenge_methods_supported: ["S256"],
  authorization_response_iss_parameter_supported: true,
  service_documentation: `${origin}/docs/mcp`,
});

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const BLOCKED_SCHEMES = new Set(["javascript:", "data:", "file:", "vbscript:", "blob:", "about:"]);

// Redirect URIs a client may register: https, http only to this computer (desktop apps), or an app's own scheme
// (cursor://, vscode://). Never a fragment.
export function redirectUriProblem(uri) {
  let u;
  try { u = new URL(uri); } catch { return "is not a URL"; }
  if (u.hash) return "must not have a fragment";
  if (BLOCKED_SCHEMES.has(u.protocol)) return "uses a scheme that isn't allowed";
  if (u.protocol === "http:" && !LOOPBACK.has(u.hostname)) return "must use https (http is only allowed for localhost)";
  return null;
}

// RFC 7591 dynamic client registration. Returns { status, body }.
export function registerClient(body) {
  const fail = (desc) => ({ status: 400, body: { error: "invalid_client_metadata", error_description: desc } });
  const uris = body?.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || uris.length > 5 || !uris.every((u) => typeof u === "string" && u.length <= 500))
    return { status: 400, body: { error: "invalid_redirect_uri", error_description: "Give 1 to 5 redirect_uris." } };
  for (const u of uris) {
    const p = redirectUriProblem(u);
    if (p) return { status: 400, body: { error: "invalid_redirect_uri", error_description: `${u} ${p}.` } };
  }
  const grants = body.grant_types ?? ["authorization_code"];
  if (!Array.isArray(grants) || !grants.includes("authorization_code")) return fail("Only the authorization_code grant is supported.");
  const method = body.token_endpoint_auth_method ?? "none";
  if (method !== "none") return fail("Only public clients (token_endpoint_auth_method \"none\") are supported; use PKCE.");
  const name = typeof body.client_name === "string" && body.client_name.trim() ? body.client_name.trim().slice(0, 80) : null;
  const clientId = CLIENT_PREFIX + b64url(JSON.stringify({ n: name, r: uris }));
  return {
    status: 201,
    body: {
      client_id: clientId,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: name ?? undefined,
      redirect_uris: uris,
      grant_types: ["authorization_code"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: SCOPE,
    },
  };
}

// { name, redirectUris } for a client id we issued, or null.
export function parseClientId(clientId) {
  if (typeof clientId !== "string" || !clientId.startsWith(CLIENT_PREFIX) || clientId.length > 4000) return null;
  try {
    const { n, r } = JSON.parse(Buffer.from(clientId.slice(CLIENT_PREFIX.length), "base64url").toString("utf8"));
    if (!Array.isArray(r) || !r.length || r.some((u) => typeof u !== "string" || redirectUriProblem(u))) return null;
    return { name: typeof n === "string" ? n : null, redirectUris: r };
  } catch { return null; }
}

// Does `given` match a registered redirect URI? Exact match, except a loopback URI may use any port (RFC 8252).
function redirectMatches(registered, given) {
  if (registered === given) return true;
  try {
    const a = new URL(registered), b = new URL(given);
    return a.protocol === "http:" && LOOPBACK.has(a.hostname) && a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search;
  } catch { return false; }
}

// Checks an authorization request (the query of /oauth/authorize). Returns one of:
//   { ok: true, client, redirectUri, state, challenge }
//   { ok: false, error, redirect? }   redirect is set when the client and redirect URI are fine, so the error can be
//                                     sent back to the client; otherwise it must only be shown to the person
export function checkAuthorizeRequest(params, origin) {
  const get = (k) => (typeof params[k] === "string" ? params[k] : undefined);
  const client = parseClientId(get("client_id"));
  if (!client) return { ok: false, error: "This app isn't registered properly (unknown client_id). Try connecting again from the app." };
  const asked = get("redirect_uri");
  const redirectUri = asked ? (client.redirectUris.some((r) => redirectMatches(r, asked)) ? asked : null)
    : client.redirectUris.length === 1 ? client.redirectUris[0] : null;
  if (!redirectUri) return { ok: false, error: "This app asked to send you back to an address it didn't register." };
  const state = get("state");
  const back = (error, description) => ({ ok: false, error: description, redirect: withParams(redirectUri, { error, error_description: description, state, iss: origin }) });
  if (get("response_type") !== "code") return back("unsupported_response_type", "Only response_type=code is supported.");
  const challenge = get("code_challenge");
  if (!challenge || !/^[A-Za-z0-9_-]{43,128}$/.test(challenge) || get("code_challenge_method") !== "S256")
    return back("invalid_request", "PKCE with code_challenge_method=S256 is required.");
  const resource = get("resource");
  if (resource && resource.replace(/\/$/, "") !== mcpResource(origin)) return back("invalid_target", "Unknown resource.");
  return { ok: true, client: { id: get("client_id"), name: client.name, host: hostOf(redirectUri) }, redirectUri, state, challenge };
}

function hostOf(uri) {
  const u = new URL(uri);
  return u.host || `${u.protocol}//`;
}

export function withParams(uri, params) {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, v);
  return u.toString();
}

// The person approved: store a one-time code (only its hash) and return where to send them.
// `db` is a Supabase service-role client.
export async function approve(db, { request, userId, origin }) {
  const code = b64url(randomBytes(32));
  const { error } = await db.from("oauth_codes").insert({
    code_hash: sha256hex(code),
    user_id: userId,
    client_id: request.client.id,
    client_name: request.client.name,
    redirect_uri: request.redirectUri,
    code_challenge: request.challenge,
    expires_at: new Date(Date.now() + CODE_TTL_MS).toISOString(),
  });
  if (error) throw new Error(error.message);
  return withParams(request.redirectUri, { code, state: request.state, iss: origin });
}

// POST /api/oauth/token. `params` is the form body. Returns { status, body }.
export async function exchangeToken(db, params) {
  const fail = (error, description, status = 400) => ({ status, body: { error, error_description: description } });
  if (params.grant_type !== "authorization_code") return fail("unsupported_grant_type", "Only authorization_code is supported.");
  const { code, code_verifier: verifier, client_id: clientId, redirect_uri: redirectUri } = params;
  if (!code || !verifier || !clientId) return fail("invalid_request", "code, code_verifier and client_id are required.");
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return fail("invalid_grant", "Invalid code_verifier.");
  const client = parseClientId(clientId);
  if (!client) return fail("invalid_client", "Unknown client_id.", 401);
  // redirect_uri is required when there's a choice; with one registered URI it defaults to that.
  const redirect = redirectUri ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : null);
  if (!redirect) return fail("invalid_request", "redirect_uri is required.");
  const { data: token, error } = await db.rpc("oauth_exchange_code", {
    p_code_hash: sha256hex(code), p_client_id: clientId, p_redirect_uri: redirect, p_challenge: pkceChallenge(verifier),
  });
  if (error) throw new Error(error.message);
  if (!token) return fail("invalid_grant", "The code is invalid, expired, already used, or doesn't match this request.");
  return { status: 200, body: { access_token: token, token_type: "Bearer", scope: SCOPE } };
}

