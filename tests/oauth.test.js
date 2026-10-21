// OAuth for the MCP server (lib/server/oauth.js): registration, the authorization request, codes and tokens.
// Plain Node, no network; the database is a fake that behaves like oauth_exchange_code in migration 0005.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  registerClient, parseClientId, checkAuthorizeRequest, approve, exchangeToken, pkceChallenge, sha256hex,
  authorizationServerMetadata, protectedResourceMetadata, redirectUriProblem,
} from "../lib/server/oauth.js";

const ORIGIN = "https://commuter.test";
const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";

function client(uris = ["https://claude.ai/api/mcp/auth_callback"], name = "Claude") {
  const r = registerClient({ client_name: name, redirect_uris: uris, grant_types: ["authorization_code", "refresh_token"], token_endpoint_auth_method: "none" });
  assert.equal(r.status, 201);
  return r.body.client_id;
}

const authorizeParams = (clientId, extra = {}) => ({
  response_type: "code", client_id: clientId, redirect_uri: "https://claude.ai/api/mcp/auth_callback",
  code_challenge: pkceChallenge(VERIFIER), code_challenge_method: "S256", state: "xyz", resource: `${ORIGIN}/api/mcp`, ...extra,
});

// Fake service-role client: stores codes, and exchanges them like the SQL function does.
function fakeDb() {
  const codes = new Map(), tokens = [];
  return {
    codes, tokens,
    from: (table) => ({ insert: async (row) => { assert.equal(table, "oauth_codes"); codes.set(row.code_hash, { ...row }); return { error: null }; } }),
    rpc: async (name, a) => {
      assert.equal(name, "oauth_exchange_code");
      const c = codes.get(a.p_code_hash);
      if (!c || c.used || Date.parse(c.expires_at) < Date.now()) return { data: null, error: null };
      c.used = true;
      if (c.client_id !== a.p_client_id || c.redirect_uri !== a.p_redirect_uri || c.code_challenge !== a.p_challenge) return { data: null, error: null };
      const t = `cmt_${tokens.length}`;
      tokens.push({ t, user: c.user_id, name: c.client_name });
      return { data: t, error: null };
    },
  };
}

test("discovery documents point at each other", () => {
  const pr = protectedResourceMetadata(ORIGIN);
  assert.equal(pr.resource, `${ORIGIN}/api/mcp`);
  assert.deepEqual(pr.authorization_servers, [ORIGIN]);
  const as = authorizationServerMetadata(ORIGIN);
  assert.equal(as.issuer, ORIGIN);
  assert.deepEqual(as.code_challenge_methods_supported, ["S256"]);
  assert.equal(as.registration_endpoint, `${ORIGIN}/api/oauth/register`);
});

test("redirect URIs: https, localhost http, or an app's own scheme", () => {
  for (const ok of ["https://claude.ai/api/mcp/auth_callback", "http://localhost:33418/callback", "http://127.0.0.1:6274/oauth/callback", "cursor://anysphere.cursor-mcp/oauth/callback", "vscode://vscode.github-authentication/did-authenticate"])
    assert.equal(redirectUriProblem(ok), null, ok);
  for (const bad of ["http://evil.example/cb", "javascript:alert(1)", "data:text/html,x", "https://a.test/cb#frag", "not a url"])
    assert.ok(redirectUriProblem(bad), bad);
});

test("registration is stateless and round-trips", () => {
  const id = client(["https://chatgpt.com/connector_platform_oauth_redirect"], "ChatGPT");
  assert.deepEqual(parseClientId(id), { name: "ChatGPT", redirectUris: ["https://chatgpt.com/connector_platform_oauth_redirect"] });
  assert.equal(parseClientId("cmc_garbage"), null);
  assert.equal(parseClientId("someone-else"), null);
  assert.equal(registerClient({ redirect_uris: [] }).status, 400);
  assert.equal(registerClient({ redirect_uris: ["http://evil.example/cb"] }).body.error, "invalid_redirect_uri");
  assert.equal(registerClient({ redirect_uris: ["https://a.test/cb"], token_endpoint_auth_method: "client_secret_basic" }).status, 400);
  assert.equal(registerClient({ redirect_uris: ["https://a.test/cb"] }).body.client_name, undefined);
});

test("authorization requests are checked before anything is shown or sent back", () => {
  const id = client();
  const ok = checkAuthorizeRequest(authorizeParams(id), ORIGIN);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.client, { id, name: "Claude", host: "claude.ai" });

  // Bad client or redirect URI: shown to the person only, never redirected
  let r = checkAuthorizeRequest(authorizeParams("cmc_nope"), ORIGIN);
  assert.equal(r.ok, false); assert.equal(r.redirect, undefined);
  r = checkAuthorizeRequest(authorizeParams(id, { redirect_uri: "https://evil.example/cb" }), ORIGIN);
  assert.equal(r.ok, false); assert.equal(r.redirect, undefined);

  // Other problems go back to the client
  r = checkAuthorizeRequest(authorizeParams(id, { code_challenge_method: "plain" }), ORIGIN);
  assert.equal(new URL(r.redirect).searchParams.get("error"), "invalid_request");
  assert.equal(new URL(r.redirect).searchParams.get("state"), "xyz");
  r = checkAuthorizeRequest(authorizeParams(id, { response_type: "token" }), ORIGIN);
  assert.equal(new URL(r.redirect).searchParams.get("error"), "unsupported_response_type");
  r = checkAuthorizeRequest(authorizeParams(id, { resource: "https://other.test/mcp" }), ORIGIN);
  assert.equal(new URL(r.redirect).searchParams.get("error"), "invalid_target");
});

test("loopback redirect URIs may use any port", () => {
  const id = client(["http://localhost:1111/callback"], "Claude Code");
  assert.equal(checkAuthorizeRequest(authorizeParams(id, { redirect_uri: "http://localhost:2222/callback" }), ORIGIN).ok, true);
  assert.equal(checkAuthorizeRequest(authorizeParams(id, { redirect_uri: "http://localhost:2222/other" }), ORIGIN).ok, false);
});

test("approve then exchange: one-time code, PKCE, same client and redirect", async () => {
  const db = fakeDb();
  const id = client();
  const req = checkAuthorizeRequest(authorizeParams(id), ORIGIN);
  const back = new URL(await approve(db, { request: req, userId: "u1", origin: ORIGIN }));
  assert.equal(back.origin + back.pathname, "https://claude.ai/api/mcp/auth_callback");
  assert.equal(back.searchParams.get("state"), "xyz");
  assert.equal(back.searchParams.get("iss"), ORIGIN);
  const code = back.searchParams.get("code");
  assert.ok(db.codes.has(sha256hex(code)), "only the hash is stored");
  assert.ok(![...db.codes.values()].some((c) => JSON.stringify(c).includes(code)));

  const params = { grant_type: "authorization_code", code, code_verifier: VERIFIER, client_id: id, redirect_uri: req.redirectUri };
  const wrong = await exchangeToken(db, { ...params, code_verifier: "x".repeat(43) });
  assert.equal(wrong.body.error, "invalid_grant"); // and the code is now used up

  const back2 = new URL(await approve(db, { request: req, userId: "u1", origin: ORIGIN }));
  const good = await exchangeToken(db, { ...params, code: back2.searchParams.get("code") });
  assert.equal(good.status, 200);
  assert.deepEqual(good.body, { access_token: "cmt_0", token_type: "Bearer", scope: "mcp" });
  const again = await exchangeToken(db, { ...params, code: back2.searchParams.get("code") });
  assert.equal(again.body.error, "invalid_grant");
  assert.deepEqual(db.tokens, [{ t: "cmt_0", user: "u1", name: "Claude" }]);
});

test("token endpoint rejects other grants and unknown clients", async () => {
  const db = fakeDb();
  assert.equal((await exchangeToken(db, { grant_type: "client_credentials" })).body.error, "unsupported_grant_type");
  assert.equal((await exchangeToken(db, { grant_type: "authorization_code", code: "c", code_verifier: VERIFIER, client_id: "nope" })).status, 401);
  assert.equal((await exchangeToken(db, { grant_type: "authorization_code", code: "c" })).body.error, "invalid_request");
});
