// The MCP server's tools. Each one is a thin wrapper over a /api/v1 endpoint: `request(args)` names the endpoint
// (`handler`, wired up in app/api/mcp/route.js), its path parameters and its query string, so a tool call goes
// through exactly the same validation, API key check and limits as the HTTP API.
// No Next.js imports, so it's testable.

const str = (description, extra = {}) => ({ type: "string", description, ...extra });
const int = (description, minimum, maximum) => ({ type: "integer", description, minimum, maximum });
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const POINT = "A point as `lat,lon`, e.g. `53.4794,-2.2453`. Must be in Greater Manchester.";

// Drops undefined/null/"" so the endpoint sees "not given".
function query(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) if (v !== undefined && v !== null && v !== "") out[k] = String(v);
  return out;
}

export const TOOLS = [
  {
    name: "list_stops",
    title: "List Metrolink stops",
    description: "List or search Metrolink tram stops. Search by name with `q`, or give `lat` and `lon` to sort nearest first. Stop ids from here work in get_stop and get_departures.",
    inputSchema: {
      type: "object",
      properties: {
        q: str("Part of a stop name, e.g. `piccadilly`."),
        lat: { type: "number", description: "Latitude, to sort stops nearest first (with `lon`)." },
        lon: { type: "number", description: "Longitude (with `lat`)." },
        limit: int("At most this many stops.", 1, 500),
      },
      additionalProperties: false,
    },
    annotations: { title: "List Metrolink stops", ...READ_ONLY },
    request: ({ q, lat, lon, limit } = {}) => ({ handler: "stops", query: query({ q, lat, lon, limit }) }),
  },
  {
    name: "get_stop",
    title: "Get a Metrolink stop",
    description: "One Metrolink stop with its platforms and the lines that call there.",
    inputSchema: {
      type: "object",
      properties: { stop: str("A stop id (e.g. `st-peters-square`), its name, or a platform code.") },
      required: ["stop"],
      additionalProperties: false,
    },
    annotations: { title: "Get a Metrolink stop", ...READ_ONLY },
    request: ({ stop }) => ({ handler: "stop", params: { stop: String(stop) }, query: {} }),
  },
  {
    name: "get_departures",
    title: "Next tram departures",
    description: "Next scheduled tram departures from a stop, from the TfGM timetable (scheduled times, not live).",
    inputSchema: {
      type: "object",
      properties: {
        stop: str("A stop id (e.g. `piccadilly`), its name, or a platform code."),
        at: str("Start time, ISO 8601 with offset, e.g. `2026-10-21T08:00:00+01:00`. Default: now.", { format: "date-time" }),
        limit: int("At most this many departures (default 10).", 1, 100),
        within: int("Only departures within this many minutes (default 120).", 1, 1440),
        route: str("Only this line, e.g. `purple-line` (ids from list_lines)."),
      },
      required: ["stop"],
      additionalProperties: false,
    },
    annotations: { title: "Next tram departures", ...READ_ONLY },
    request: ({ stop, at, limit, within, route }) => ({ handler: "departures", params: { stop: String(stop) }, query: query({ at, limit, within, route }) }),
  },
  {
    name: "list_lines",
    title: "List Metrolink lines",
    description: "All Metrolink lines (and any replacement buses in the timetable).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { title: "List Metrolink lines", ...READ_ONLY },
    request: () => ({ handler: "routes", query: {} }),
  },
  {
    name: "get_line",
    title: "Get a Metrolink line",
    description: "One Metrolink line with its stops in order for each direction.",
    inputSchema: {
      type: "object",
      properties: { line: str("A line id from list_lines, e.g. `purple-line`.") },
      required: ["line"],
      additionalProperties: false,
    },
    annotations: { title: "Get a Metrolink line", ...READ_ONLY },
    request: ({ line }) => ({ handler: "route", params: { route: String(line) }, query: {} }),
  },
  {
    name: "list_park_and_rides",
    title: "List park and rides",
    description: "Metrolink park and ride car parks that plan_journey considers, with their stops and locations.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { title: "List park and rides", ...READ_ONLY },
    request: () => ({ handler: "parkAndRides", query: {} }),
  },
  {
    name: "plan_journey",
    title: "Plan a journey",
    description: "Ranked ways to travel between two points in Greater Manchester: drive to each Metrolink park and ride and take a direct tram, or drive all the way. Ranked on total minutes plus daily cost (time valued at £30/hour), tagged Best, Fastest and Cheapest. Drive times are estimates, not live traffic. Give either `at` (one exact time) or `leave` (a usual leave time) with `days`.",
    inputSchema: {
      type: "object",
      properties: {
        from: str(`Start. ${POINT}`),
        to: str(`Destination. ${POINT}`),
        at: str("Leave at this exact time, ISO 8601 with offset. Default: now.", { format: "date-time" }),
        leave: str("A usual leave time, `HH:MM` (UK time). Plans for the next of `days` at that time.", { pattern: "^\\d{2}:\\d{2}$" }),
        days: { type: "array", items: { type: "integer", minimum: 1, maximum: 7 }, description: "With `leave`: ISO weekdays, 1 = Monday. Default Monday to Friday." },
        parking: { type: "number", minimum: 0, description: "Daily parking cost in pounds when driving all the way. Default 0." },
        mpg: { type: "number", exclusiveMinimum: 0, maximum: 200, description: "The car's miles per gallon. Default 30." },
      },
      required: ["from", "to"],
      additionalProperties: false,
    },
    annotations: { title: "Plan a journey", ...READ_ONLY },
    request: ({ from, to, at, leave, days, parking, mpg }) => ({
      handler: "journeys",
      query: query({ from, to, at, leave, days: Array.isArray(days) ? days.join(",") : days, parking, mpg }),
    }),
  },
  {
    name: "search_places",
    title: "Search addresses",
    description: "Find an address, postcode or place in Greater Manchester and get its coordinates for plan_journey. Uses a paid maps service, so it has much lower limits (by default 2 a minute, 50 a day): only call it when you need coordinates you don't already have.",
    inputSchema: {
      type: "object",
      properties: { q: str("An address, postcode or place name, at least 3 characters, e.g. `M2 5PD`.", { minLength: 3 }) },
      required: ["q"],
      additionalProperties: false,
    },
    annotations: { title: "Search addresses", ...READ_ONLY, openWorldHint: true },
    request: ({ q }) => ({ handler: "places", query: query({ q }) }),
  },
  {
    name: "get_status",
    title: "API status",
    description: "Whether the API is up, and which timetable versions it is using (dates the timetable covers).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { title: "API status", ...READ_ONLY },
    request: () => ({ handler: "status", query: {} }),
  },
];

export const INSTRUCTIONS = [
  "Greater Manchester Metrolink tram timetable and commute planning.",
  "Times come from the published TfGM timetable: they are scheduled, not live, and drive times in plan_journey are estimates without live traffic.",
  "plan_journey needs coordinates; if the user gives an address or postcode, call search_places once to get them (it has low limits), and reuse the result.",
  "All times are UK time (Europe/London).",
].join(" ");
