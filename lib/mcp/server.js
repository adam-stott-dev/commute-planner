// MCP server (Streamable HTTP, JSON responses only) over the public API. Stateless, so it fits serverless functions:
// no sessions, no server-sent events, every POST answered on its own.
// Speaks both eras of the protocol on the same endpoint:
//   modern (2026-07-28)  each request carries its version in params._meta and the MCP-Protocol-Version header,
//                        plus Mcp-Method / Mcp-Name headers that must match the body; `server/discover` instead
//                        of a handshake
//   legacy (2025-03-26 to 2025-11-25)  `initialize` handshake; we never hand out an Mcp-Session-Id
// Auth: a bearer token, either from signing in (OAuth, lib/server/oauth.js) or the caller's API key (also accepted as
// X-API-Key, or ?api_key= in the URL). Both are api_keys rows. Tool calls run the matching /api/v1 handler with
// that token, so they count against its limits like any other request.
// Origin: the endpoint never uses cookies, and nothing works without a key a malicious page wouldn't have, so any
// well-formed Origin is allowed (browser-based MCP clients need that); a malformed one gets 403.
// No Next.js imports, so it's testable.
import { TOOLS, INSTRUCTIONS } from "./tools.js";
import { resourceMetadataUrl } from "../server/oauth.js";

export const MODERN_VERSIONS = ["2026-07-28"];
export const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const SUPPORTED = [...MODERN_VERSIONS, ...LEGACY_VERSIONS];
const META_VERSION = "io.modelcontextprotocol/protocolVersion";

export const SERVER_INFO = { name: "commuter", title: "Commuter: Greater Manchester trams and commutes", version: "1.0.0" };

export const MCP_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, X-API-Key, Content-Type, Accept, MCP-Protocol-Version, Mcp-Method, Mcp-Name, Mcp-Session-Id, Last-Event-ID",
  "Access-Control-Expose-Headers": "WWW-Authenticate, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, X-RateLimit-Limit-Day, X-RateLimit-Remaining-Day, Retry-After",
  "Access-Control-Max-Age": "86400",
};
const RATE_HEADERS = ["X-RateLimit-Limit", "X-RateLimit-Remaining", "X-RateLimit-Reset", "X-RateLimit-Limit-Day", "X-RateLimit-Remaining-Day", "Retry-After"];
// Points MCP clients at the OAuth sign-in (lib/server/oauth.js), so people can connect without handling a key.
const challenge = (origin, extra = "") => `Bearer realm="Commuter API", resource_metadata="${resourceMetadataUrl(origin)}"${extra}`;

const json = (body, status = 200, headers = {}) =>
  new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { ...(body === null ? {} : { "Content-Type": "application/json" }), "Cache-Control": "no-store", ...MCP_CORS, ...headers },
  });
const rpcError = (id, code, message, data) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message, ...(data ? { data } : {}) } });

// Thrown inside a request to answer it with a JSON-RPC error and this HTTP status.
class RpcFailure extends Error {
  constructor(status, code, message, { data, headers } = {}) { super(message); Object.assign(this, { status, code, data, headers }); }
}

export const apiKeyFrom = (request) => {
  const auth = request.headers.get("authorization");
  const m = auth && /^Bearer\s+(\S+)\s*$/i.exec(auth);
  // ?api_key= is for clients that can't send headers (e.g. connectors that only take a URL); it ends up in logs.
  return m?.[1] ?? request.headers.get("x-api-key") ?? new URL(request.url).searchParams.get("api_key") ?? null;
};

// Mcp-Name may be sent as =?base64?...?= when the value isn't plain ASCII.
function headerValue(v) {
  const m = v && /^=\?base64\?(.*)\?=$/.exec(v);
  if (!m) return v;
  try { return Buffer.from(m[1], "base64").toString("utf8"); } catch { return null; }
}

function checkArgs(tool, args) {
  if (args == null) args = {};
  if (typeof args !== "object" || Array.isArray(args)) return "`arguments` must be an object.";
  const props = tool.inputSchema.properties;
  for (const k of tool.inputSchema.required ?? []) if (args[k] === undefined || args[k] === null || args[k] === "") return `\`${k}\` is required.`;
  for (const k of Object.keys(args)) if (!props[k]) return `Unknown argument \`${k}\`. Expected: ${Object.keys(props).join(", ") || "none"}.`;
  return null;
}

// Runs one tool. `run(call, key)` returns the /api/v1 handler's Response.
async function callTool(params, { run, key, rateHeaders, origin }) {
  const tool = TOOLS.find((t) => t.name === params?.name);
  if (!tool) throw new RpcFailure(200, -32602, `Unknown tool: ${params?.name}`);
  const args = params.arguments ?? {};
  const bad = checkArgs(tool, args);
  if (bad) return { content: [{ type: "text", text: bad }], isError: true };

  const res = await run(tool.request(args), key);
  for (const h of RATE_HEADERS) { const v = res.headers.get(h); if (v != null) rateHeaders[h] = v; }
  const body = await res.json().catch(() => null);
  if (res.status === 401) {
    // A missing or revoked key: answer the whole request with 401 so the client can tell the person.
    throw new RpcFailure(401, -32001, body?.error?.message || "That API key is not recognised.", {
      headers: { "WWW-Authenticate": challenge(origin, ', error="invalid_token"') },
    });
  }
  if (!res.ok) {
    let text = body?.error?.message || `The API answered ${res.status}.`;
    if (res.status === 429 && res.headers.get("retry-after")) text += ` Try again in ${res.headers.get("retry-after")} seconds.`;
    return { content: [{ type: "text", text }], isError: true, structuredContent: body ?? undefined };
  }
  return { content: [{ type: "text", text: JSON.stringify(body) }], structuredContent: body };
}

const toolList = () => TOOLS.map(({ request, ...t }) => t);

async function dispatch(msg, { modern, ...ctx }) {
  const p = msg.params ?? {};
  switch (msg.method) {
    case "initialize": {
      if (modern) throw new RpcFailure(400, -32601, `initialize is not part of protocol ${MODERN_VERSIONS[0]}. Supported versions: ${SUPPORTED.join(", ")}.`);
      const version = LEGACY_VERSIONS.includes(p.protocolVersion) ? p.protocolVersion : LEGACY_VERSIONS[0];
      return { protocolVersion: version, capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS };
    }
    case "server/discover":
      return { supportedVersions: SUPPORTED, capabilities: { tools: { listChanged: false } }, instructions: INSTRUCTIONS, ...(modern ? { ttlMs: 3600000, cacheScope: "public" } : { serverInfo: SERVER_INFO }) };
    case "ping":
      return {};
    case "tools/list":
      return { tools: toolList(), ...(modern ? { ttlMs: 3600000, cacheScope: "public" } : {}) };
    case "tools/call":
      return callTool(p, ctx);
    default:
      throw new RpcFailure(modern ? 404 : 200, -32601, `Method not found: ${msg.method}`);
  }
}

// Answers one JSON-RPC message: { status, body, headers }, where body null means 202 with nothing.
async function answer(msg, ctx) {
  if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") return { status: 400, body: rpcError(msg?.id, -32600, "Invalid request: expected a JSON-RPC 2.0 message.") };
  if (typeof msg.method !== "string") return { status: 202, body: null }; // a response to us; we never ask anything
  const isNotification = msg.id === undefined;
  const { headers } = ctx;
  const metaVersion = msg.params?._meta?.[META_VERSION];
  const headerVersion = headers.get("mcp-protocol-version");
  const modern = metaVersion !== undefined;
  try {
    if (modern) {
      if (!MODERN_VERSIONS.includes(metaVersion))
        throw new RpcFailure(400, -32022, "Unsupported protocol version", { data: { supported: SUPPORTED, requested: metaVersion } });
      if (headerVersion !== metaVersion) throw new RpcFailure(400, -32020, `Header mismatch: MCP-Protocol-Version header '${headerVersion ?? ""}' does not match _meta value '${metaVersion}'`);
      if (headers.get("mcp-method") !== msg.method) throw new RpcFailure(400, -32020, `Header mismatch: Mcp-Method header '${headers.get("mcp-method") ?? ""}' does not match body value '${msg.method}'`);
      if (msg.method === "tools/call" && headerValue(headers.get("mcp-name")) !== msg.params?.name)
        throw new RpcFailure(400, -32020, `Header mismatch: Mcp-Name header '${headers.get("mcp-name") ?? ""}' does not match body value '${msg.params?.name}'`);
    } else if (headerVersion && !LEGACY_VERSIONS.includes(headerVersion)) {
      throw new RpcFailure(400, -32022, "Unsupported protocol version", { data: { supported: SUPPORTED, requested: headerVersion } });
    }
    if (isNotification) return { status: 202, body: null };
    const result = await dispatch(msg, { ...ctx, modern });
    if (modern) Object.assign(result, { resultType: "complete", _meta: { "io.modelcontextprotocol/serverInfo": SERVER_INFO } });
    return { status: 200, body: { jsonrpc: "2.0", id: msg.id, result } };
  } catch (err) {
    if (!(err instanceof RpcFailure)) throw err;
    if (isNotification && err.status < 400) return { status: 202, body: null };
    return { status: err.status, body: rpcError(msg.id, err.code, err.message, err.data), headers: err.headers };
  }
}

// The whole endpoint. `run(call, key)` runs a tool's API request; `needKey` is false only without a key store
// (local development), mirroring the HTTP API.
export async function handleMcp(request, { run, needKey = true }) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: MCP_CORS });
  if (request.method !== "POST") return json(rpcError(null, -32000, "Method not allowed: send JSON-RPC messages with POST."), 405, { Allow: "POST, OPTIONS" });
  const origin = request.headers.get("origin");
  if (origin && origin !== "null") { try { new URL(origin); } catch { return json(rpcError(null, -32000, "Invalid Origin header."), 403); } }

  const key = apiKeyFrom(request);
  if (needKey && !key) {
    const origin = new URL(request.url).origin;
    return json(rpcError(null, -32001, `Sign in to connect (your MCP client should offer this), or send an API key as an \`Authorization: Bearer <key>\` header. See ${origin}/docs/mcp.`), 401, { "WWW-Authenticate": challenge(origin) });
  }

  let msg;
  try { msg = await request.json(); } catch { return json(rpcError(null, -32700, "Parse error: the body must be JSON."), 400); }

  const rateHeaders = {};
  const ctx = { run, key, rateHeaders, headers: request.headers, origin: new URL(request.url).origin };
  try {
    if (Array.isArray(msg)) {
      // Batches were allowed in 2025-03-26 only; answer each message, leaving out notifications.
      if (!msg.length) return json(rpcError(null, -32600, "Invalid request: empty batch."), 400);
      const outs = [];
      for (const m of msg) {
        const r = await answer(m, ctx);
        if (r.status === 401) return json(r.body, 401, r.headers);
        if (r.body) outs.push(r.body);
      }
      return outs.length ? json(outs, 200, rateHeaders) : json(null, 202);
    }
    const r = await answer(msg, ctx);
    return json(r.body, r.status, { ...rateHeaders, ...r.headers });
  } catch (err) {
    console.error(err);
    return json(rpcError(msg?.id, -32603, "Something went wrong on our side."), 500);
  }
}
