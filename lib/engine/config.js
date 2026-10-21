// App-wide settings. Per-user values (home, mpg) live in the database.

export const TZ = "Europe/London";

// Greater Manchester only for now (Metrolink timetable coverage).
export const AREA = { name: "Greater Manchester", minLat: 53.33, maxLat: 53.69, minLon: -2.73, maxLon: -1.91 };

export const PLANS = { free: { maxRoutes: 2 }, premium: { maxRoutes: 10 } }; // premium not sold yet

export const EXTRAS = {
  parkMins: 3, // park and get onto the platform
  windowMins: 30, // look this far either side of the platform time to work out how often trams run
  maxWalkKm: 2.0, // furthest walk considered from a tram stop to the destination
  walkKmh: 4.8, walkDetour: 1.25,
  estimate: { perKmMins: 1.8, baseMins: 4, roadKmPerStraightKm: 1.9 }, // rough drive estimate (no traffic)
  returnFrom: "17:00", returnTo: "18:00", // leave-work window for a route saved before return times existed
  checkEveryMins: 5, // background checks inside each route's leave window
  liveRefreshSecs: 60, // an open, focused dashboard refreshes live times this often
  liveReuseSecs: 55, // a TomTom answer younger than this is reused (just under the refresh, so each refresh is new)
};

export const COSTS = {
  defaultMpg: 30,
  petrolPencePerLitre: 174.5, // UK average E10, week ending 4 Oct 2026
  daysPerWeek: 3,
  valueOfTimePerHour: 30, // ranking: each £1 a day counts as 2 minutes
};

// Metrolink adult anytime 1-day travelcard (= contactless daily cap), checked 15 Oct 2026 on tfgm.com.
// Keyed by "lowest zone-highest zone" travelled.
export const FARES = {
  "1-1": 2.7, "2-2": 2.7, "3-3": 2.7, "4-4": 2.7,
  "1-2": 4.3, "2-3": 3.5, "3-4": 3.5,
  "1-3": 6.1, "2-4": 4.7,
  "1-4": 7.1,
};

// TfGM's 16 Metrolink park and ride sites (all free with a valid Metrolink ticket) plus Abraham Moss.
// `stop` must match the stop name in the timetable data.
export const PARK_AND_RIDES = [
  { id: "ashton-moss", stop: "Ashton Moss", spaces: 184 },
  { id: "ashton-west", stop: "Ashton West", spaces: 184 },
  { id: "brooklands", stop: "Brooklands", spaces: 84 },
  { id: "bury", stop: "Bury", name: "Bury Interchange", spaces: 96, fullBy: "07:15" },
  { id: "derker", stop: "Derker", spaces: 235 },
  { id: "east-didsbury", stop: "East Didsbury", spaces: 278 },
  { id: "hollinwood", stop: "Hollinwood", spaces: 178 },
  { id: "ladywell", stop: "Ladywell", spaces: 432 },
  { id: "navigation-road", stop: "Navigation Road", spaces: 66 },
  { id: "oldham-mumps", stop: "Oldham Mumps", spaces: 182 },
  { id: "parkway", stop: "Parkway", spaces: 341 },
  { id: "radcliffe", stop: "Radcliffe", spaces: 458 },
  { id: "rochdale-station", stop: "Rochdale Railway Station", spaces: 202 },
  { id: "sale-water-park", stop: "Sale Water Park", spaces: 285 },
  { id: "shaw", stop: "Shaw and Crompton", spaces: 86 },
  { id: "whitefield", stop: "Whitefield", spaces: 318 },
  { id: "abraham-moss", stop: "Abraham Moss", unofficial: true },
];
