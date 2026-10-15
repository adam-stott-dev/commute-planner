// TomTom Routing (live traffic) and Search (geocoding). Free tier: 20,000 routing requests a month.
import { AREA } from "./config.js";
import { inArea } from "./geo.js";

export async function liveDrive(from, to, key) {
  const url = `https://api.tomtom.com/routing/1/calculateRoute/${from.lat},${from.lon}:${to.lat},${to.lon}/json` +
    `?key=${encodeURIComponent(key)}&traffic=true&travelMode=car&routeType=fastest&computeTravelTimeFor=all&departAt=now`;
  let r;
  for (let attempt = 0; attempt < 3; attempt++) {
    r = await fetch(url);
    if (r.status !== 429 && r.status !== 403) break;
    await new Promise((ok) => setTimeout(ok, 400 * (attempt + 1)));
  }
  if (!r.ok) throw new Error(`TomTom ${r.status}`);
  const s = (await r.json()).routes[0].summary;
  return { driveMins: Math.round(s.travelTimeInSeconds / 60), delayMins: Math.round((s.trafficDelayInSeconds || 0) / 60), km: +(s.lengthInMeters / 1000).toFixed(1) };
}

export async function geocode(q, key) {
  const url = `https://api.tomtom.com/search/2/geocode/${encodeURIComponent(q)}.json?key=${encodeURIComponent(key)}` +
    `&countrySet=GB&limit=8&language=en-GB&topLeft=${AREA.maxLat},${AREA.minLon}&btmRight=${AREA.minLat},${AREA.maxLon}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`TomTom ${r.status}`);
  const j = await r.json();
  return (j.results || [])
    .map((x) => ({ label: x.address?.freeformAddress, lat: x.position?.lat, lon: x.position?.lon }))
    .filter((x) => x.label && inArea(x))
    .slice(0, 5);
}

// Run tasks two at a time with a short pause, to stay under TomTom's ~5 requests/second.
export async function paced(items, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += 2) {
    if (i) await new Promise((ok) => setTimeout(ok, 250));
    out.push(...await Promise.all(items.slice(i, i + 2).map(fn)));
  }
  return out;
}
