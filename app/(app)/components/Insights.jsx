"use client";
// Charts page: when traffic peaks on each route, built only from the live readings already stored (no TomTom calls).
// Routes are grouped by destination, since only routes to the same place compare. Per destination:
//   - typical door-to-door time by leave time, one line per route (hover for each route's time and traffic delay)
//   - best time to leave, peak, and how much a bad day adds, for each route
//   - typical time by weekday and leave time (heatmap) for one route at a time
//   - each morning's typical time over the chosen weeks, to see whether it's getting better or worse
import { useEffect, useMemo, useRef, useState } from "react";
import * as store from "@/lib/local-store.js";
import Header from "./Header.jsx";

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const WEEKS = [4, 8, 12];
const SERIES = 8; // categorical colour slots (--s1 … --s8); a destination with more routes shows its best 8
const fromHHMM = (s) => { const [h, m] = String(s).split(":").map(Number); return h * 60 + m; };
const toHHMM = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const DAY_MS = 86400000;
const dayNum = (date) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);
const dayLabel = (n, withDay) => new Date(n * DAY_MS).toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(withDay && { weekday: "short" }), timeZone: "UTC" });
const routeLabel = (r) => (r.mode === "drive" ? "Drive all the way" : `Park at ${r.name}`);

async function api(path, opts = {}) {
  const r = await fetch(`/api/v1${path}`, { ...opts, headers: { "Content-Type": "application/json", ...(opts.headers || {}) } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error?.message || `Request failed (${r.status})`);
  return d;
}

export default function Insights({ local = false }) {
  const [weeks, setWeeks] = useState(local ? 4 : 8); // this browser keeps 4 weeks
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    let alive = true;
    setError(null);
    const req = local
      ? (({ routes, readings }) => api(`/me/insights?weeks=${weeks}`, { method: "POST", body: JSON.stringify({ routes, readings }) }))(store.localData())
      : api(`/me/insights?weeks=${weeks}`);
    req.then((d) => alive && setData(d)).catch((e) => alive && setError(e.message));
    return () => { alive = false; };
  }, [local, weeks]);

  const groups = useMemo(() => (data ? groupRoutes(data) : []), [data]);
  const anyData = groups.some((g) => g.items.some((x) => x.ins.slots.length));

  return (
    <>
      <Header page="charts" />
      <div className="page-head">
        <div>
          <h1>When traffic peaks</h1>
          <p className="sub">From your {local ? "live checks in this browser" : "automatic live checks"}. Nothing here uses extra traffic lookups.</p>
        </div>
        <div className="seg" role="group" aria-label="Period">
          {WEEKS.map((w) => (
            <button key={w} className={w === weeks ? "on" : ""} aria-pressed={w === weeks} onClick={() => setWeeks(w)} disabled={local && w > 4}
              title={local && w > 4 ? "This browser keeps 4 weeks of checks" : undefined}>{w} weeks</button>
          ))}
        </div>
      </div>
      {error && <p className="err">{error}</p>}
      {!data && !error && <p className="muted">Loading…</p>}
      {data && !data.routes.length && (
        <div className="card empty">
          <h2>No routes yet</h2>
          <p>Add a route on the main page and its live checks will build these charts.</p>
          <a className="btn primary" href="/">Add a route</a>
        </div>
      )}
      {data && !!data.routes.length && !anyData && (
        <div className="card empty">
          <h2>Not enough checks yet</h2>
          <p>{local ? "Charts build up from the live checks this browser makes while the main page is open in your leave window."
            : "Charts build up from the automatic checks every 5 minutes in each route's leave window. Check back after a morning or two."}</p>
        </div>
      )}
      {anyData && groups.map((g) => <DestCharts key={g.key} group={g} weeks={data.weeks} />)}
      {anyData && (
        <details className="about">
          <summary>How these are worked out</summary>
          <p>
            Each automatic route gets a live traffic check every 5 minutes inside its leave window (and while the main page is open).
            Typical means the middle value of those checks; a bad day is the slowest 1 in 10. Checks with an error, no trams, or a car park
            that's likely full are left out.
          </p>
          <p>Best time and peak only count leave times checked on at least 2 days. Paused routes keep their older checks.</p>
        </details>
      )}
    </>
  );
}

// Routes to the same place, with a colour slot each (by when they were added, so a route keeps its colour).
function groupRoutes(data) {
  const ins = new Map(data.insights.map((x) => [x.route_id, x]));
  const m = new Map();
  for (const r of data.routes) {
    const key = `${r.dest_label}|${Number(r.dest_lat).toFixed(4)}|${Number(r.dest_lon).toFixed(4)}`;
    if (!m.has(key)) m.set(key, { key, label: r.dest_label, items: [] });
    m.get(key).items.push({ route: r, ins: ins.get(r.id) });
  }
  for (const g of m.values()) {
    // Over 8 routes: keep the 8 with the quickest best time (colours still follow the order they were added).
    const withData = g.items.filter((x) => x.ins?.slots.length);
    g.noData = g.items.filter((x) => !x.ins?.slots.length).map((x) => routeLabel(x.route));
    const kept = new Set([...withData].sort((a, b) => (a.ins.best?.typicalMins ?? 1e9) - (b.ins.best?.typicalMins ?? 1e9)).slice(0, SERIES).map((x) => x.route.id));
    g.hidden = withData.length - kept.size;
    g.items = withData.filter((x) => kept.has(x.route.id)).map((x, i) => ({ ...x, color: `var(--s${i + 1})` }));
  }
  return [...m.values()].filter((g) => g.items.length);
}

function DestCharts({ group, weeks }) {
  const [focus, setFocus] = useState(null);
  const items = group.items;
  const single = items.length === 1;
  const shown = single ? items[0].route.id : focus;

  const peakSeries = items.map((x) => ({
    id: x.route.id, name: routeLabel(x.route), color: x.color,
    points: x.ins.slots.map((s) => ({ x: fromHHMM(s.slot), y: s.typicalMins, lo: s.lowMins, hi: s.highMins, s })),
  }));
  const now = Math.floor(Date.now() / DAY_MS);
  const trendSeries = items.map((x) => ({
    id: x.route.id, name: routeLabel(x.route), color: x.color,
    points: x.ins.mornings.map((m) => ({ x: dayNum(m.date), y: m.typicalMins, lo: m.bestMins, hi: m.worstMins, m })),
  }));
  const mornings = Math.max(...items.map((x) => x.ins.mornings.length));

  return (
    <section className="group">
      <div className="group-head">
        <h2>To {group.label}</h2>
        <span className="muted small">{items.length} route{items.length === 1 ? "" : "s"}{group.hidden ? ` (${group.hidden} more not shown)` : ""}</span>
      </div>
      {!!group.noData.length && <p className="muted small">No checks yet for {group.noData.join(", ")}. Only automatic routes are checked.</p>}

      <div className="card chart-card">
        <h3>Typical door-to-door time by leave time</h3>
        <p className="muted small">{single ? "The shaded band runs from a good day to a bad day (1 in 10)." : "Pick a route to see its range from a good day to a bad day."}</p>
        {!single && <ChartLegend items={items} focus={focus} setFocus={setFocus} />}
        <LineChart series={peakSeries} focus={shown} gap={10} xTick={timeTicks} xLabel={toHHMM}
          ariaLabel={`Typical journey time by leave time to ${group.label}`}
          tip={(x) => ({
            title: `Leave at ${toHHMM(x)}`,
            rows: peakSeries.map((s) => {
              const p = s.points.find((q) => q.x === x);
              return p && { key: s.id, color: s.color, value: `${p.y} min`, label: s.name, note: `arrive ${p.s.arrive}${p.s.delayMins ? `, ${p.s.delayMins} min traffic` : ""}, bad day ${p.hi}` };
            }).filter(Boolean),
          })} />
        <SlotTable items={items} />
      </div>

      <div className="stat-grid">
        {items.map((x) => <RouteStats key={x.route.id} item={x} />)}
      </div>

      <WeekdayCard items={items} />

      {mornings >= 2 && (
        <div className="card chart-card">
          <h3>Each morning over the last {weeks} weeks</h3>
          <p className="muted small">Typical time across the leave window each day. {single ? "The band runs from that morning's quickest to slowest check." : ""}</p>
          {!single && <ChartLegend items={items} focus={focus} setFocus={setFocus} />}
          <LineChart series={trendSeries} focus={shown} gap={4} dots xDomain={[now - weeks * 7 + 1, now]} xTick={dateTicks} xLabel={(n) => dayLabel(n)}
            ariaLabel={`Typical journey time each morning to ${group.label}`}
            tip={(x) => ({
              title: dayLabel(x, true),
              rows: trendSeries.map((s) => {
                const p = s.points.find((q) => q.x === x);
                return p && { key: s.id, color: s.color, value: `${p.y} min`, label: s.name, note: `quickest ${p.lo}, slowest ${p.hi}` };
              }).filter(Boolean),
            })} />
          <Trend items={items} />
        </div>
      )}
    </section>
  );
}

function ChartLegend({ items, focus, setFocus }) {
  return (
    <div className="chart-legend">
      {items.map((x) => (
        <button key={x.route.id} className={`key${focus === x.route.id ? " on" : ""}${focus && focus !== x.route.id ? " off" : ""}`} aria-pressed={focus === x.route.id}
          onClick={() => setFocus(focus === x.route.id ? null : x.route.id)}>
          <i style={{ background: x.color }} />{routeLabel(x.route)}
        </button>
      ))}
    </div>
  );
}

// Best time, peak and how much a bad day adds, for one route.
function RouteStats({ item }) {
  const { route, ins, color } = item;
  const b = ins.best, p = ins.peak, st = ins.steady;
  return (
    <div className="card stats">
      <div className="stats-head"><i style={{ background: color }} /><strong>{routeLabel(route)}</strong></div>
      <dl>
        <div><dt>Best time to leave</dt><dd>{b ? <>{b.slot}<small>{b.typicalMins} min, arrive {b.arrive}</small></> : "–"}</dd></div>
        <div><dt>Peak</dt><dd>{p ? <>{p.slot}<small>{p.typicalMins} min{b && p.typicalMins > b.typicalMins ? `, ${p.typicalMins - b.typicalMins} min slower` : ""}</small></> : "–"}</dd></div>
        <div><dt>Most reliable</dt><dd>{st ? <>{st.slot}<small>{st.highMins - st.typicalMins > 0 ? `a bad day adds ${st.highMins - st.typicalMins} min` : "barely changes"}</small></> : "–"}</dd></div>
        <div><dt>Mornings checked</dt><dd>{ins.mornings.length}<small>{ins.readings} checks</small></dd></div>
      </dl>
    </div>
  );
}

// The same numbers as the leave-time chart, as a table (for screen readers and anyone who wants exact values).
function SlotTable({ items }) {
  const slots = [...new Set(items.flatMap((x) => x.ins.slots.map((s) => s.slot)))].sort((a, b) => fromHHMM(a) - fromHHMM(b));
  return (
    <details className="as-table">
      <summary>Show as a table</summary>
      <div className="scroll-x">
        <table>
          <thead><tr><th>Leave</th>{items.map((x) => <th key={x.route.id}>{routeLabel(x.route)}</th>)}</tr></thead>
          <tbody>{slots.map((slot) => (
            <tr key={slot}><td>{slot}</td>{items.map((x) => {
              const s = x.ins.slots.find((q) => q.slot === slot);
              return <td key={x.route.id}>{s ? `${s.typicalMins} min (bad day ${s.highMins}, ${s.days} day${s.days === 1 ? "" : "s"})` : "–"}</td>;
            })}</tr>
          ))}</tbody>
        </table>
      </div>
    </details>
  );
}

// Getting better or worse: the last week's typical time against the weeks before it.
function Trend({ items }) {
  const lines = items.map((x) => {
    const ms = x.ins.mornings;
    if (ms.length < 4) return null;
    const last = dayNum(ms[ms.length - 1].date);
    const med = (xs) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };
    const recent = ms.filter((m) => dayNum(m.date) > last - 7).map((m) => m.typicalMins);
    const before = ms.filter((m) => dayNum(m.date) <= last - 7).map((m) => m.typicalMins);
    if (!recent.length || before.length < 2) return null;
    const d = med(recent) - med(before);
    return { id: x.route.id, name: routeLabel(x.route), text: d === 0 ? "about the same as the weeks before" : `${Math.abs(d)} min ${d > 0 ? "slower" : "quicker"} than the weeks before`, d };
  }).filter(Boolean);
  if (!lines.length) return null;
  return (
    <ul className="trend">
      {lines.map((l) => <li key={l.id}><strong>{l.name}:</strong> last 7 days {l.text}.</li>)}
    </ul>
  );
}

// Typical time by weekday and leave time, for one route at a time.
function WeekdayCard({ items }) {
  const [id, setId] = useState(items[0].route.id);
  const [hover, setHover] = useState(null);
  const item = items.find((x) => x.route.id === id) || items[0];
  const ins = item.ins;
  const slots = ins.slots.map((s) => s.slot);
  const days = ins.weekdays.filter((d) => Object.keys(d.slots).length);
  const values = days.flatMap((d) => Object.values(d.slots).map((v) => v.typicalMins));
  if (!days.length || !values.length) return null;
  const lo = Math.min(...values), hi = Math.max(...values);
  const pct = (v) => (hi === lo ? 0 : Math.round(((v - lo) / (hi - lo)) * 100));
  const ranked = days.filter((d) => d.typicalMins != null).sort((a, b) => a.typicalMins - b.typicalMins);
  const quiet = ranked[0], busy = ranked[ranked.length - 1];
  const step = slots.length > 12 ? 3 : 1; // label every 15 minutes when the window is long
  const readout = hover
    ? `${DAY_NAMES[hover.dow - 1]} ${hover.slot ? `leaving ${hover.slot}` : "across the window"}: typically ${hover.v.typicalMins} min (${hover.v.days} morning${hover.v.days === 1 ? "" : "s"})`
    : ranked.length > 1 && busy.typicalMins > quiet.typicalMins
      ? `${DAY_NAMES[busy.dow - 1]} is usually the slowest day (${busy.typicalMins} min) and ${DAY_NAMES[quiet.dow - 1]} the quickest (${quiet.typicalMins} min).`
      : "Hover or tab through a cell for its value.";
  return (
    <div className="card chart-card">
      <div className="spread" style={{ alignItems: "flex-start", flexWrap: "wrap" }}>
        <div>
          <h3>By day of the week</h3>
          <p className="muted small">Typical minutes door to door. Darker is slower.</p>
        </div>
        {items.length > 1 && (
          <select aria-label="Route" value={item.route.id} onChange={(e) => { setId(e.target.value); setHover(null); }} style={{ width: "auto", maxWidth: "100%" }}>
            {items.map((x) => <option key={x.route.id} value={x.route.id}>{routeLabel(x.route)}</option>)}
          </select>
        )}
      </div>
      <div className="scroll-x">
        <table className="heat" onMouseLeave={() => setHover(null)}>
          <thead>
            <tr><th />{slots.map((s, i) => <th key={s} scope="col">{i % step === 0 ? s : ""}</th>)}<th scope="col" className="all">Window</th></tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={d.dow}>
                <th scope="row">{DAY_NAMES[d.dow - 1]}</th>
                {slots.map((s) => {
                  const v = d.slots[s];
                  if (!v) return <td key={s} className="none" aria-label={`${DAY_NAMES[d.dow - 1]} ${s}: no checks`} />;
                  const p = pct(v.typicalMins);
                  return (
                    <td key={s} tabIndex={0} aria-label={`${DAY_NAMES[d.dow - 1]} ${s}: ${v.typicalMins} minutes`}
                      style={{ background: `color-mix(in oklab, var(--seq-hi) ${p}%, var(--seq-lo))`, color: p > 60 ? "var(--seq-ink-hi)" : "var(--ink)" }}
                      onMouseEnter={() => setHover({ dow: d.dow, slot: s, v })} onFocus={() => setHover({ dow: d.dow, slot: s, v })} onBlur={() => setHover(null)}>
                      {v.typicalMins}
                    </td>
                  );
                })}
                <td className="all" tabIndex={d.typicalMins != null ? 0 : undefined}
                  onMouseEnter={() => d.typicalMins != null && setHover({ dow: d.dow, slot: null, v: d })} onFocus={() => setHover({ dow: d.dow, slot: null, v: d })} onBlur={() => setHover(null)}>
                  {d.typicalMins ?? "–"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="heat-foot">
        <span className="readout small" aria-live="polite">{readout}</span>
        <span className="heat-scale small"><span>{lo}</span><i /><span>{hi} min</span></span>
      </div>
    </div>
  );
}

// ---------- A small SVG line chart: one y axis (minutes), crosshair and tooltip, optional good-to-bad-day band. ----------

function useWidth() {
  const ref = useRef(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(el); setW(Math.floor(el.getBoundingClientRect().width));
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

function niceY(min, max) {
  const range = Math.max(1, max - min);
  const step = [1, 2, 5, 10, 15, 20, 30, 60].find((s) => range / s <= 5) || 60;
  const lo = Math.max(0, Math.floor(min / step) * step), hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let t = lo; t <= (hi === lo ? hi + step : hi); t += step) ticks.push(t);
  return { lo, hi: ticks[ticks.length - 1], ticks };
}
function timeTicks(a, b, width) {
  const want = Math.max(2, Math.floor(width / 70));
  const step = [5, 10, 15, 30, 60, 120].find((s) => (b - a) / s <= want) || 120;
  const out = [];
  for (let t = Math.ceil(a / step) * step; t <= b; t += step) out.push(t);
  return out;
}
function dateTicks(a, b, width) {
  const want = Math.max(2, Math.floor(width / 80));
  const step = [7, 14, 28].find((s) => (b - a) / s <= want) || 28;
  const out = [];
  // Mondays (day 0 of the Unix epoch was a Thursday, so Monday is n % 7 === 4).
  for (let t = a; t <= b; t++) if (((t % 7) + 7) % 7 === 4 && (out.length === 0 || t - out[out.length - 1] >= step)) out.push(t);
  return out;
}

function LineChart({ series, focus, gap, dots = false, xDomain, xTick, xLabel, tip, ariaLabel, height = 230 }) {
  const [ref, width] = useWidth();
  const [hx, setHx] = useState(null);
  const pts = series.flatMap((s) => s.points);
  const xs = [...new Set(pts.map((p) => p.x))].sort((a, b) => a - b);
  const W = Math.max(width, 260), H = height, m = { l: 34, r: 10, t: 10, b: 24 };
  let [x0, x1] = xDomain || [xs[0], xs[xs.length - 1]];
  if (x0 === x1) { x0 -= 5; x1 += 5; }
  const showBand = (s) => focus === s.id;
  const yVals = pts.map((p) => p.y).concat(series.filter(showBand).flatMap((s) => s.points.flatMap((p) => [p.lo, p.hi])));
  const y = niceY(Math.min(...yVals), Math.max(...yVals));
  const X = (v) => m.l + ((v - x0) / (x1 - x0)) * (W - m.l - m.r);
  const Y = (v) => m.t + (1 - (v - y.lo) / (y.hi - y.lo)) * (H - m.t - m.b);
  // Lines break where checks are missing for longer than `gap`, so the chart doesn't invent times in between.
  const runs = (points) => {
    const out = [];
    for (const p of points) {
      const last = out[out.length - 1];
      if (last && p.x - last[last.length - 1].x <= gap) last.push(p); else out.push([p]);
    }
    return out;
  };
  const line = (run, key = "y") => run.map((p, i) => `${i ? "L" : "M"}${X(p.x).toFixed(1)},${Y(p[key]).toFixed(1)}`).join("");
  const band = (run) => `${line(run, "hi")}L${[...run].reverse().map((p) => `${X(p.x).toFixed(1)},${Y(p.lo).toFixed(1)}`).join("L")}Z`;
  const nearest = (px) => xs.reduce((a, b) => (Math.abs(X(b) - px) < Math.abs(X(a) - px) ? b : a), xs[0]);
  const move = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    setHx(nearest(e.clientX - r.left));
  };
  const key = (e) => {
    const i = xs.indexOf(hx);
    if (e.key === "ArrowRight") { e.preventDefault(); setHx(xs[Math.min(xs.length - 1, i + 1)] ?? xs[0]); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); setHx(xs[Math.max(0, i - 1)] ?? xs[xs.length - 1]); }
    else if (e.key === "Escape") setHx(null);
  };
  const t = hx != null ? tip(hx) : null;
  const order = [...series].sort((a, b) => (a.id === focus) - (b.id === focus)); // focused route drawn on top
  const ticks = xTick(x0, x1, W - m.l - m.r);
  return (
    <div className="chart" ref={ref}>
      {width > 0 && (
        <svg width={W} height={H} role="img" aria-label={`${ariaLabel}. Use the left and right arrow keys to read values.`} tabIndex={0}
          onPointerMove={move} onPointerLeave={() => setHx(null)} onKeyDown={key} onBlur={() => setHx(null)}>
          {y.ticks.map((v) => (
            <g key={v}>
              <line className="grid" x1={m.l} x2={W - m.r} y1={Y(v)} y2={Y(v)} />
              <text className="axis" x={m.l - 6} y={Y(v)} dy="0.32em" textAnchor="end">{v}</text>
            </g>
          ))}
          {ticks.map((v) => <text key={v} className="axis" x={X(v)} y={H - 6} textAnchor="middle">{xLabel(v)}</text>)}
          {order.filter(showBand).map((s) => runs(s.points).map((run, i) => run.length > 1
            ? <path key={`${s.id}b${i}`} d={band(run)} fill={s.color} opacity="0.16" />
            : <line key={`${s.id}b${i}`} x1={X(run[0].x)} x2={X(run[0].x)} y1={Y(run[0].hi)} y2={Y(run[0].lo)} stroke={s.color} strokeOpacity="0.35" strokeWidth="6" strokeLinecap="round" />))}
          {order.map((s) => {
            const dim = focus && focus !== s.id;
            return (
              <g key={s.id} opacity={dim ? 0.28 : 1}>
                {runs(s.points).map((run, i) => run.length > 1
                  ? <path key={i} d={line(run)} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
                  : <circle key={i} cx={X(run[0].x)} cy={Y(run[0].y)} r="3" fill={s.color} />)}
                {dots && s.points.map((p) => <circle key={p.x} cx={X(p.x)} cy={Y(p.y)} r="2.5" fill={s.color} />)}
              </g>
            );
          })}
          {hx != null && (
            <g pointerEvents="none">
              <line className="crosshair" x1={X(hx)} x2={X(hx)} y1={m.t} y2={H - m.b} />
              {order.map((s) => {
                const p = s.points.find((q) => q.x === hx);
                return p && <circle key={s.id} className="hover-dot" cx={X(p.x)} cy={Y(p.y)} r="4.5" fill={s.color} />;
              })}
            </g>
          )}
        </svg>
      )}
      {t && t.rows.length > 0 && (
        <div className="tooltip" style={{ left: X(hx) + 252 <= W ? X(hx) + 12 : Math.max(0, X(hx) - 252) }} role="status">
          <div className="tt-title">{t.title}</div>
          {t.rows.map((r) => (
            <div className="tt-row" key={r.key}>
              <i style={{ background: r.color }} />
              <div><strong>{r.value}</strong> {r.label}<div className="muted">{r.note}</div></div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
