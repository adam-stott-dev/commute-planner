// MCP server for AI assistants (Streamable HTTP): the public API's tools, with the caller's API key as a bearer
// token. The protocol lives in lib/mcp/server.js; this file only wires each tool to its /api/v1 handler, which
// checks the key and its limits exactly as for a direct HTTP request.
import { handleMcp } from "@/lib/mcp/server.js";
import { keyStoreConfig } from "@/lib/server/api-keys.js";
import { GET as stops } from "../v1/stops/route.js";
import { GET as stop } from "../v1/stops/[stop]/route.js";
import { GET as departures } from "../v1/stops/[stop]/departures/route.js";
import { GET as routes } from "../v1/routes/route.js";
import { GET as route } from "../v1/routes/[route]/route.js";
import { GET as parkAndRides } from "../v1/park-and-rides/route.js";
import { GET as journeys } from "../v1/journeys/route.js";
import { GET as places } from "../v1/places/route.js";
import { GET as status } from "../v1/status/route.js";

const HANDLERS = { stops, stop, departures, routes, route, parkAndRides, journeys, places, status };

export const dynamic = "force-dynamic";

function runner(request) {
  const origin = new URL(request.url).origin;
  return ({ handler, params = {}, query = {} }, key) => {
    const url = new URL(`/api/v1/mcp/${handler}`, origin);
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    // A fresh request with only the key: no cookies or browser headers, so it's always treated as a key request.
    const inner = new Request(url, { headers: key ? { "x-api-key": key } : {} });
    return HANDLERS[handler](inner, { params: Promise.resolve(params) });
  };
}

const handle = (request) => handleMcp(request, { run: runner(request), needKey: !!keyStoreConfig() });
export { handle as POST, handle as GET, handle as DELETE, handle as OPTIONS };
