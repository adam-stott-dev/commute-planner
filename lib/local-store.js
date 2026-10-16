// No-database mode: this browser's home, routes and live readings, kept in local storage.
const KEY = "commuter:v1";
const DAY = 86400000;

function read() {
  try { return { profile: null, routes: [], readings: [], ...JSON.parse(localStorage.getItem(KEY) || "{}") }; }
  catch { return { profile: null, routes: [], readings: [] }; }
}
function write(data) {
  const since = Date.now() - 28 * DAY; // same 4 weeks the history uses
  data.readings = data.readings.filter((r) => Date.parse(r.taken_at) >= since).slice(-3000);
  localStorage.setItem(KEY, JSON.stringify(data));
}
function change(fn) { const d = read(); fn(d); write(d); }

export const localData = read;
export const saveProfile = (profile) => change((d) => { d.profile = { ...d.profile, ...profile }; });

// At most `max` routes per browser (the server ignores any beyond that), so every one can be checked live.
function checkLimit(routes, max) {
  if (routes.length > max) throw new Error("route_limit");
}
export const addRoutes = (rows, max) => change((d) => {
  const at = new Date().toISOString();
  d.routes.push(...rows.map((r) => ({ ...r, id: crypto.randomUUID(), created_at: at })));
  checkLimit(d.routes, max);
});
export const updateRoute = (id, patch, max) => change((d) => {
  d.routes = d.routes.map((r) => (r.id === id ? { ...r, ...patch } : r));
  checkLimit(d.routes, max);
});
export const deleteRoute = (id) => change((d) => {
  d.routes = d.routes.filter((r) => r.id !== id);
  d.readings = d.readings.filter((r) => r.route_id !== id);
});
// Keeps one reading per route per slot, like the database's unique key.
export const addReadings = (rows) => change((d) => {
  const k = (r) => `${r.route_id}|${r.local_date}|${r.slot}`;
  const fresh = new Set(rows.map(k));
  d.readings = [...d.readings.filter((r) => !fresh.has(k(r))), ...rows];
});

// The dashboard as of the last successful live refresh, so the page can show it straight away and while offline.
const LAST = "commuter:last-refresh";
export function lastRefresh(local) {
  try { const s = JSON.parse(localStorage.getItem(LAST) || "null"); return s && s.local === local && s.status?.routes ? s : null; }
  catch { return null; }
}
export function keepRefresh(status, at, local) {
  try { localStorage.setItem(LAST, JSON.stringify({ local, at, status })); } catch { /* storage full or blocked */ }
}
export function forgetRefresh() {
  try { localStorage.removeItem(LAST); } catch { /* ignore */ }
}
