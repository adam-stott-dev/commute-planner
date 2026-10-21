// MCP server (/api/mcp): both protocol eras, auth, and tool calls mapped onto the API. Plain Node, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleMcp, apiKeyFrom } from "../lib/mcp/server.js";
import { TOOLS } from "../lib/mcp/tools.js";

const MODERN = "2026-07-28";

// A fake API: records each call and answers with `reply(call)` (default 200 { ok: true }).
function fakeApi(reply = () => [200, { ok: true }]) {
  const calls = [];
  const run = async (call, key) => {
    calls.push({ ...call, key });
    const [status, body, headers = {}] = reply(call);
    return Response.json(body, { status, headers });
  };
  return { calls, run };
}

function post(body, headers = {}) {
  return new Request("https://example.test/api/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: "Bearer k_test", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const modern = (id, method, params = {}, extraHeaders = {}) => post(
  { jsonrpc: "2.0", id, method, params: { ...params, _meta: { "io.modelcontextprotocol/protocolVersion": MODERN, "io.modelcontextprotocol/clientCapabilities": {} } } },
  { "mcp-protocol-version": MODERN, "mcp-method": method, ...(method === "tools/call" ? { "mcp-name": params.name } : {}), ...extraHeaders },
);

test("legacy clients: initialize, initialized notification, tools/list", async () => {
  const { run } = fakeApi();
  let res = await handleMcp(post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } }), { run });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("mcp-session-id"), null); // stateless
  const init = await res.json();
  assert.equal(init.result.protocolVersion, "2025-06-18");
  assert.deepEqual(init.result.capabilities, { tools: { listChanged: false } });

  res = await handleMcp(post({ jsonrpc: "2.0", method: "notifications/initialized" }, { "mcp-protocol-version": "2025-06-18" }), { run });
  assert.equal(res.status, 202);
  assert.equal(await res.text(), "");

  res = await handleMcp(post({ jsonrpc: "2.0", id: 2, method: "tools/list" }, { "mcp-protocol-version": "2025-06-18" }), { run });
  const list = await res.json();
  assert.deepEqual(list.result.tools.map((t) => t.name), TOOLS.map((t) => t.name));
  assert.equal(list.result.tools[0].request, undefined);
  assert.equal(list.result.resultType, undefined);
});

test("legacy initialize with an unknown version gets our newest legacy version", async () => {
  const res = await handleMcp(post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {} } }), fakeApi());
  assert.equal((await res.json()).result.protocolVersion, "2025-11-25");
});

test("modern clients: server/discover and tools/list carry resultType and cache hints", async () => {
  let res = await handleMcp(modern(1, "server/discover"), fakeApi());
  assert.equal(res.status, 200);
  const d = (await res.json()).result;
  assert.deepEqual(d.supportedVersions.slice(0, 2), [MODERN, "2025-11-25"]);
  assert.equal(d.resultType, "complete");
  assert.equal(d.cacheScope, "public");
  assert.equal(d._meta["io.modelcontextprotocol/serverInfo"].name, "commuter");

  res = await handleMcp(modern(2, "tools/list"), fakeApi());
  const l = (await res.json()).result;
  assert.equal(l.tools.length, TOOLS.length);
  assert.ok(l.ttlMs > 0);
});

test("modern clients: version and header checks", async () => {
  // Unsupported version
  let res = await handleMcp(post({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2099-01-01" } } }, { "mcp-protocol-version": "2099-01-01", "mcp-method": "tools/list" }), fakeApi());
  assert.equal(res.status, 400);
  let e = (await res.json()).error;
  assert.equal(e.code, -32022);
  assert.equal(e.data.requested, "2099-01-01");
  assert.ok(e.data.supported.includes(MODERN));

  // Header doesn't match _meta, missing Mcp-Method, wrong Mcp-Name
  for (const headers of [{ "mcp-protocol-version": "2025-11-25" }, { "mcp-method": "" }, { "mcp-name": "get_status_x" }]) {
    res = await handleMcp(modern(2, "tools/call", { name: "get_status", arguments: {} }, headers), fakeApi());
    assert.equal(res.status, 400, JSON.stringify(headers));
    assert.equal((await res.json()).error.code, -32020);
  }

  // Base64-encoded Mcp-Name is decoded before comparing
  res = await handleMcp(modern(3, "tools/call", { name: "get_status", arguments: {} }, { "mcp-name": `=?base64?${Buffer.from("get_status").toString("base64")}?=` }), fakeApi());
  assert.equal(res.status, 200);

  // Unknown method: 404 with -32601; initialize isn't a modern method
  res = await handleMcp(modern(4, "resources/list"), fakeApi());
  assert.equal(res.status, 404);
  assert.equal((await res.json()).error.code, -32601);
  res = await handleMcp(modern(5, "initialize"), fakeApi());
  assert.equal(res.status, 400);
});

test("a legacy request with an unknown MCP-Protocol-Version header is rejected", async () => {
  const res = await handleMcp(post({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { "mcp-protocol-version": "2030-01-01" }), fakeApi());
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error.code, -32022);
});

test("auth: bearer, X-API-Key or ?api_key=; none gets 401 with a Bearer challenge", async () => {
  assert.equal(apiKeyFrom(new Request("https://x.test", { headers: { authorization: "Bearer abc" } })), "abc");
  assert.equal(apiKeyFrom(new Request("https://x.test", { headers: { "x-api-key": "def" } })), "def");
  assert.equal(apiKeyFrom(new Request("https://x.test/api/mcp?api_key=ghi")), "ghi");
  const res = await handleMcp(post({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { authorization: "" }), fakeApi());
  assert.equal(res.status, 401);
  assert.match(res.headers.get("www-authenticate"), /^Bearer .*resource_metadata="https:\/\/example\.test\/\.well-known\/oauth-protected-resource\/api\/mcp"/);
  // Without a key store (local development) no key is needed
  const open = await handleMcp(post({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { authorization: "" }), { ...fakeApi(), needKey: false });
  assert.equal(open.status, 200);
});

test("tool calls run the matching API request with the caller's key", async () => {
  const api = fakeApi(() => [200, { departures: [{ time: "08:01" }] }, { "X-RateLimit-Remaining": "59" }]);
  const res = await handleMcp(modern(1, "tools/call", { name: "get_departures", arguments: { stop: "piccadilly", limit: 3 } }), api);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-ratelimit-remaining"), "59");
  const r = (await res.json()).result;
  assert.deepEqual(api.calls, [{ handler: "departures", params: { stop: "piccadilly" }, query: { limit: "3" }, key: "k_test" }]);
  assert.deepEqual(r.structuredContent, { departures: [{ time: "08:01" }] });
  assert.deepEqual(JSON.parse(r.content[0].text), r.structuredContent);
  assert.equal(r.isError, undefined);
});

test("plan_journey turns days into the API's comma list", async () => {
  const api = fakeApi();
  await handleMcp(post({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "plan_journey", arguments: { from: "53.6,-2.3", to: "53.48,-2.25", leave: "07:30", days: [1, 3], parking: 0 } } }), api);
  assert.deepEqual(api.calls[0].query, { from: "53.6,-2.3", to: "53.48,-2.25", leave: "07:30", days: "1,3", parking: "0" });
});

test("API errors become tool errors the model can read; a bad key becomes HTTP 401", async () => {
  let api = fakeApi(() => [429, { error: { code: "rate_limited", message: "Requests that use live traffic or address search are limited to 2 a minute." } }, { "Retry-After": "40" }]);
  let res = await handleMcp(post({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_places", arguments: { q: "M2 5PD" } } }), api);
  assert.equal(res.status, 200);
  let r = (await res.json()).result;
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /2 a minute\. Try again in 40 seconds\./);
  assert.equal(res.headers.get("retry-after"), "40");

  api = fakeApi(() => [401, { error: { code: "invalid_api_key", message: "That API key is not recognised." } }]);
  res = await handleMcp(post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_status", arguments: {} } }), api);
  assert.equal(res.status, 401);
  assert.match(res.headers.get("www-authenticate"), /invalid_token/);
  assert.equal((await res.json()).id, 2);
});

test("unknown tools are protocol errors; bad arguments are tool errors and never reach the API", async () => {
  const api = fakeApi();
  let res = await handleMcp(post({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "nope", arguments: {} } }), api);
  assert.equal((await res.json()).error.code, -32602);
  res = await handleMcp(post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_stop", arguments: {} } }), api);
  let r = (await res.json()).result;
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /`stop` is required/);
  res = await handleMcp(post({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get_stop", arguments: { stop: "x", foo: 1 } } }), api);
  assert.match((await res.json()).result.content[0].text, /Unknown argument `foo`/);
  assert.equal(api.calls.length, 0);
});

test("transport edges: GET is 405, bad JSON is a parse error, batches are answered", async () => {
  let res = await handleMcp(new Request("https://example.test/api/mcp", { headers: { authorization: "Bearer k" } }), fakeApi());
  assert.equal(res.status, 405);
  res = await handleMcp(post("{not json"), fakeApi());
  assert.equal((await res.json()).error.code, -32700);
  res = await handleMcp(post([{ jsonrpc: "2.0", id: 1, method: "ping" }, { jsonrpc: "2.0", method: "notifications/initialized" }, { jsonrpc: "2.0", id: 2, method: "tools/list" }]), fakeApi());
  const out = await res.json();
  assert.deepEqual(out.map((m) => m.id), [1, 2]);
  res = await handleMcp(post({ jsonrpc: "2.0", id: 1, method: "ping" }, { origin: "not a url" }), fakeApi());
  assert.equal(res.status, 403);
});

test("every tool's request names a handler the route wires up", () => {
  const wired = new Set(["stops", "stop", "departures", "routes", "route", "parkAndRides", "journeys", "places", "status"]);
  const sample = { stop: "x", line: "x", from: "1,1", to: "1,1", q: "abc" };
  for (const t of TOOLS) {
    const args = Object.fromEntries((t.inputSchema.required ?? []).map((k) => [k, sample[k]]));
    assert.ok(wired.has(t.request(args).handler), t.name);
  }
});

test("setup links: just the URL (the client signs in), or with a key", async () => {
  const { mcpSetup } = await import("../lib/mcp/links.js");
  const url = "https://example.test/api/mcp";
  const open = mcpSetup("https://example.test");
  const cursor = new URL(open.cursor);
  assert.equal(cursor.searchParams.get("name"), "commuter");
  assert.deepEqual(JSON.parse(atob(cursor.searchParams.get("config"))), { url });
  assert.deepEqual(JSON.parse(decodeURIComponent(open.vscode.slice("vscode:mcp/install?".length))), { name: "commuter", type: "http", url });
  assert.equal(open.claudeCode, `claude mcp add --transport http commuter ${url}`);

  const keyed = mcpSetup("https://example.test", "ck_abc+/=");
  assert.deepEqual(JSON.parse(atob(new URL(keyed.cursor).searchParams.get("config"))), { url, headers: { Authorization: "Bearer ck_abc+/=" } });
  assert.match(keyed.claudeCode, / --header "Authorization: Bearer ck_abc\+\/="$/);
});
