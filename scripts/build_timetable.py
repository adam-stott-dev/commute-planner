#!/usr/bin/env python3
"""Build lib/engine/timetable-data.js from TfGM's GTFS feed (Metrolink only).

Usage:
  1. Download https://odata.tfgm.com/opendata/downloads/TfGMgtfsnew.zip
  2. python3 scripts/build_timetable.py path/to/TfGMgtfsnew.zip [last_date YYYY-MM-DD]
  3. Commit and push (Vercel redeploys).

Unlike the single-user site, this keeps every Metrolink stop and every trip's full calling pattern,
so the app can work out the tram leg from any park and ride to the stop nearest any destination.

Output (gzipped JSON, base64 in a JS module):
  stops    [{name, lat, lon, zones:[..]}]          every Metrolink stop (zones from TfGM's zone map)
  lines    [{name, colour}]
  patterns [{line, dest, stops:[stopIdx..], mins:[minutes after first stop..]}]  distinct stopping patterns
  days     {"YYYY-MM-DD": dayIdx}
  dayTrips [[patternIdx, startMinute, patternIdx, startMinute, ...], ...]  trips running on each kind of day
"""
import base64, csv, gzip, io, json, sys, zipfile, collections, datetime as dt, os

ZIP = sys.argv[1]
TODAY = dt.date.today()
START = TODAY - dt.timedelta(days=TODAY.weekday())
LAST = dt.date.fromisoformat(sys.argv[2]) if len(sys.argv) > 2 else TODAY + dt.timedelta(days=20)
OUT = os.path.join(os.path.dirname(__file__), "..", "lib", "engine", "timetable-data.js")
SUFFIX = " (Manchester Metrolink)"
DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
COLOURS = {"Blue Line": "#2a8fd6", "Green Line": "#5cb85c", "Red Line": "#e2231a", "Purple Line": "#7b2d8e",
           "Navy Line": "#1f3a68", "Pink Line": "#e5007e", "Yellow Line": "#f5c400"}
# Metrolink fare zones (TfGM zone map, via Wikipedia's stop list, Oct 2026). Boundary stops have two.
ZONES = {
 "Abraham Moss":"2","Altrincham":"4","Anchorage":"2","Ashton Moss":"3","Ashton-under-Lyne":"3","Ashton West":"3",
 "Audenshaw":"3","Baguley":"3","Barlow Moor Road":"2/3","Benchill":"4","Besses o'th'Barn":"3","Bowker Vale":"2/3",
 "Broadway":"2","Brooklands":"3/4","Burton Road":"3","Bury":"4","Cemetery Road":"3","Central Park":"2","Chorlton":"2",
 "Clayton Hall":"2","Cornbrook":"1/2","Crossacres":"4","Crumpsall":"2","Dane Road":"3","Deansgate-Castlefield":"1",
 "Derker":"3/4","Didsbury Village":"3","Droylsden":"3","East Didsbury":"3","Eccles":"2","Edge Lane":"2/3",
 "Etihad Campus":"2","Exchange Quay":"2","Exchange Square":"1","Failsworth":"3","Firswood":"2","Freehold":"3",
 "Harbour City":"2","Heaton Park":"3","Hollinwood":"3","Holt Town":"2","Imperial War Museum":"2",
 "Kingsway Business Park":"4","Ladywell":"2","Langworthy":"2","Manchester Airport":"4","Market Street":"1",
 "Martinscroft":"4","MediaCityUK":"2","Milnrow":"4","Monsall":"2","Moor Road":"3","Navigation Road":"4",
 "New Islington":"1","Newbold":"4","Newhey":"4","Newton Heath and Moston":"2/3","Northern Moor":"3",
 "Old Trafford":"2","Oldham Central":"3","Oldham King Street":"3","Oldham Mumps":"3","Parkway":"2/3",
 "Peel Hall":"4","Piccadilly":"1","Piccadilly Gardens":"1","Pomona":"2","Prestwich":"3","Queens Road":"2",
 "Radcliffe":"4","Robinswood Road":"4","Rochdale Railway Station":"4","Rochdale Town Centre":"4","Roundthorn":"3/4",
 "Sale":"3","Sale Water Park":"3","Salford Quays":"2","Shadowmoss":"4","Shaw and Crompton":"4","Shudehill":"1",
 "South Chadderton":"3","St Peter's Square":"1","St Werburgh's Road":"2/3","Stretford":"2/3","The Trafford Centre":"3",
 "Timperley":"4","Trafford Bar":"2","Trafford Palazzo":"3","Velopark":"2","Victoria":"1","Village":"2","Weaste":"2",
 "West Didsbury":"3","Westwood":"3","Wharfside":"2","Whitefield":"3/4","Withington":"3","Wythenshawe Park":"3",
 "Wythenshawe Town Centre":"4",
}

z = zipfile.ZipFile(ZIP)
def rows(name):
    return csv.DictReader(io.TextIOWrapper(z.open(name), encoding="utf-8-sig"))

routes = {r["route_id"]: r for r in rows("routes.txt") if r["route_type"] == "0" and "Replacement" not in r["route_short_name"]}
trips = {t["trip_id"]: t for t in rows("trips.txt") if t["route_id"] in routes}
gstops = {s["stop_id"]: s for s in rows("stops.txt") if s["stop_name"].endswith(SUFFIX)}
name_of = {sid: s["stop_name"][: -len(SUFFIX)] for sid, s in gstops.items()}
names = sorted(set(name_of.values()))
missing = [n for n in names if n not in ZONES]
if missing: sys.exit(f"No fare zone for: {missing} - add them to ZONES")
ix = {n: i for i, n in enumerate(names)}
def centre(n):
    pts = [(float(s["stop_lat"]), float(s["stop_lon"])) for sid, s in gstops.items() if name_of[sid] == n]
    return round(sum(p[0] for p in pts) / len(pts), 5), round(sum(p[1] for p in pts) / len(pts), 5)
stops_out = [{"name": n, "lat": centre(n)[0], "lon": centre(n)[1], "zones": [int(x) for x in ZONES[n].split("/")]} for n in names]

def mins(t):
    h, m, _ = map(int, t.split(":")); return h * 60 + m

stop_times = collections.defaultdict(list)
for r in rows("stop_times.txt"):
    if r["trip_id"] in trips and r["stop_id"] in gstops:
        stop_times[r["trip_id"]].append((int(r["stop_sequence"]), r["stop_id"], r["departure_time"]))

services = {t["service_id"] for t in trips.values()}
calendar = {r["service_id"]: r for r in rows("calendar.txt") if r["service_id"] in services}
exceptions = collections.defaultdict(dict)
for r in rows("calendar_dates.txt"):
    if r["service_id"] in services: exceptions[r["date"]][r["service_id"]] = r["exception_type"]
def active(date):
    ds = date.strftime("%Y%m%d")
    out = {s for s, c in calendar.items() if c["start_date"] <= ds <= c["end_date"] and c[DAYS[date.weekday()]] == "1"}
    for s, e in exceptions.get(ds, {}).items(): (out.add if e == "1" else out.discard)(s)
    return out

lines, patterns, pat_ix = [], [], {}
trip_rec = {}
for tid, stl in stop_times.items():
    stl.sort()
    seq = [ix[name_of[s]] for _, s, _ in stl]
    t0 = mins(stl[0][2])
    offs = [mins(t) - t0 for _, _, t in stl]
    line = routes[trips[tid]["route_id"]]["route_short_name"]
    if line not in lines: lines.append(line)
    key = (lines.index(line), tuple(seq), tuple(offs))
    if key not in pat_ix:
        pat_ix[key] = len(patterns)
        patterns.append({"line": key[0], "dest": seq[-1], "stops": list(seq), "mins": list(offs)})
    trip_rec[tid] = (pat_ix[key], t0)

day_lists, days = [], {}
d = START
while d <= LAST:
    act = active(d)
    lst = sorted({trip_rec[t] for t, tr in trips.items() if tr["service_id"] in act and t in trip_rec})
    flat = [v for pair in lst for v in pair]
    if flat not in day_lists: day_lists.append(flat)
    days[d.isoformat()] = day_lists.index(flat)
    d += dt.timedelta(days=1)

feed = next(rows("feed_info.txt"), {})
data = {"builtAt": dt.datetime.now().isoformat(timespec="minutes"), "feedVersion": feed.get("feed_version"),
        "from": START.isoformat(), "to": LAST.isoformat(), "stops": stops_out,
        "lines": [{"name": n, "colour": COLOURS.get(n, "#888")} for n in lines],
        "patterns": patterns, "days": days, "dayTrips": day_lists}
raw = json.dumps(data, separators=(",", ":")).encode()
packed = base64.b64encode(gzip.compress(raw, mtime=0)).decode()
with open(OUT, "w") as f:
    f.write("// Generated by scripts/build_timetable.py from TfGM's GTFS feed (Metrolink). Do not edit by hand.\n")
    f.write(f"// Covers {data['from']} to {data['to']}, built {data['builtAt']}.\n")
    f.write('import { gunzipSync } from "node:zlib";\n')
    f.write(f'const PACKED = "{packed}";\n')
    f.write('const TT = JSON.parse(gunzipSync(Buffer.from(PACKED, "base64")).toString("utf8"));\nexport default TT;\n')
print(f"{len(stops_out)} stops, {len(lines)} lines, {len(patterns)} patterns, {len(day_lists)} day types over {len(days)} days; "
      f"raw {len(raw)//1024} KB, packed {len(packed)//1024} KB")
