"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import * as store from "@/lib/local-store.js";
import { EXTRAS } from "@/lib/engine/config.js";

// True in no-database mode: no sign-in, and this browser keeps the data (lib/local-store.js).
const Local = createContext(false);
// When the page last refreshed live times, and whether that's recent enough to call them live.
const Freshness = createContext({ fresh: false, refreshedAt: 0, refreshing: false });
const REFRESH_MS = EXTRAS.liveRefreshSecs * 1000;
const clock = (t) => new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });
const send = (method, path, body) => api(path, { method, body: JSON.stringify(body) });
const post = (path, body) => send("POST", path, body);

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const hhmm = (t) => String(t || "").slice(0, 5);
const money = (n) => `£${Number(n || 0).toFixed(2)}`;
const daysText = (days) => {
  const d = [...days].sort();
  if (d.join() === "1,2,3,4,5") return "Mon–Fri";
  if (d.length === 7) return "Every day";
  return d.map((x) => DAY_NAMES[x - 1]).join(", ");
};
// Everything goes through the public API (/api/v1, see /docs); signed-in calls carry the session cookie.
// GETs the API marks cacheable (address search, journeys, history) are reused from the browser's HTTP cache.
async function api(path, opts = {}) {
  const r = await fetch(`/api/v1${path}`, { ...opts, headers: { "Content-Type": "application/json", ...(opts.headers || {}) } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error?.message || `Request failed (${r.status})`);
  return d;
}
const friendly = (e, local) => (String(e?.message || e).includes("route_limit")
  ? local ? "This browser can keep up to 10 routes. Delete one first."
    : "The free plan checks 2 routes automatically. Pause one first (premium with up to 10 is coming)."
  : String(e?.message || e));

export default function App({ local = false }) {
  return <Local.Provider value={local}><Dashboard /></Local.Provider>;
}

function Dashboard() {
  const local = useContext(Local);
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);
  const [modal, setModal] = useState(null); // "home" | "add" | "auto" | { edit: route }
  const [refreshedAt, setRefreshedAt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [offline, setOffline] = useState(false);
  const [, setTick] = useState(0);
  const statusRef = useRef(null), busy = useRef(false), lastStart = useRef(0);

  const load = useCallback(async () => {
    const s = local ? await post("/me/dashboard", (({ profile, routes, readings }) => ({ profile, routes, recent: readings.slice(-200) }))(store.localData()))
      : await api("/me/dashboard", { cache: "no-store" });
    statusRef.current = s; setStatus(s);
    return s;
  }, [local]);

  // Live times: checks the routes that have live checks on, then reloads the dashboard. If anything fails (most
  // often no connection) the page keeps showing the last refresh, which is also kept in this browser for next time.
  const refresh = useCallback(async () => {
    if (busy.current) return;
    busy.current = true; lastStart.current = Date.now(); setRefreshing(true);
    try {
      if (!navigator.onLine) throw new Error("offline");
      let s = await load(); // also brings estimates up to date for leaving now
      if (s.profile?.home_lat != null && s.routes.some((r) => r.route.active)) {
        if (local) await checkLocal();
        else await api("/me/live-checks", { method: "POST" });
        s = await load();
      }
      const at = Date.now();
      setRefreshedAt(at); setOffline(false); setError(null);
      store.keepRefresh(s, at, local);
    } catch (e) {
      setOffline(!navigator.onLine);
      if (!statusRef.current) setError(navigator.onLine ? e.message : "You're offline. Times will load when you reconnect.");
    } finally { busy.current = false; setRefreshing(false); }
  }, [local, load]);

  // Show the last refresh straight away, refresh on load, then every minute while the page is in front of you.
  useEffect(() => {
    const last = store.lastRefresh(local);
    if (last) { statusRef.current = last.status; setStatus(last.status); setRefreshedAt(last.at); }
    let timer, alive = true;
    const inFocus = () => document.visibilityState === "visible" && document.hasFocus();
    const schedule = () => {
      clearTimeout(timer);
      if (!alive || !inFocus()) return;
      timer = setTimeout(async () => { await refresh(); schedule(); }, Math.max(0, lastStart.current + REFRESH_MS - Date.now()));
    };
    const pause = () => clearTimeout(timer);
    const reconnect = async () => { await refresh(); schedule(); };
    const disconnect = () => setOffline(true);
    refresh().then(schedule);
    const ticker = setInterval(() => setTick((n) => n + 1), 5000);
    window.addEventListener("focus", schedule); window.addEventListener("blur", pause);
    document.addEventListener("visibilitychange", schedule);
    window.addEventListener("online", reconnect); window.addEventListener("offline", disconnect);
    return () => {
      alive = false; clearTimeout(timer); clearInterval(ticker);
      window.removeEventListener("focus", schedule); window.removeEventListener("blur", pause);
      document.removeEventListener("visibilitychange", schedule); window.removeEventListener("online", reconnect);
      window.removeEventListener("offline", disconnect);
    };
  }, [local, refresh]);
  useEffect(() => {
    if (!status || modal) return;
    if (status.profile?.home_lat == null) setModal("home");
    else if (!status.routes.length) setModal("add");
  }, [status]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error && !status) return <><Header /><div className="card empty"><p className="err">{error}</p><button onClick={refresh}>Try again</button></div></>;
  if (!status) return <><Header /><p className="muted">Loading…</p></>;
  const activeCount = status.routes.filter((r) => r.route.active).length;
  const groups = groupByDest(status.routes);
  // Live while refreshed in the last minute (or a refresh is under way and the last one was close to that).
  const age = Date.now() - refreshedAt;
  const fresh = !offline && refreshedAt > 0 && (age <= REFRESH_MS || (refreshing && age <= 2 * REFRESH_MS));
  const saved = () => { setModal(null); refresh(); };

  return (
    <Freshness.Provider value={{ fresh, refreshedAt, refreshing }}>
      <Header email={status.email} onSettings={() => setModal("home")} />
      <div className="page-head">
        <div>
          <h1>Your commute</h1>
          {status.profile?.home_label && <p className="sub">From {status.profile.home_label}</p>}
        </div>
        <div className="row">
          {status.routes.length > 1 && <button onClick={() => setModal("auto")}>{local ? "Live checks" : "Automatic checks"} ({activeCount} of {status.maxRoutes})</button>}
          <button className="primary" onClick={() => setModal("add")}>Add route</button>
        </div>
      </div>
      {offline && refreshedAt > 0 && <p className="notice">You're offline, so these are the times from the last refresh at {clock(refreshedAt)}.</p>}
      {groups.map((g) => <DestGroup key={g.key} group={g} onEdit={(route) => setModal({ edit: route })} />)}
      {!status.routes.length && (
        <div className="card empty">
          <h2>No routes yet</h2>
          <p>Add where you're going and we'll compare every park and ride with driving all the way.</p>
          <button className="primary" onClick={() => setModal("add")}>Add your first route</button>
        </div>
      )}
      {!!status.routes.length && <Legend />}
      <details className="about">
        <summary>How times and costs are worked out</summary>
        <p>
          {activeCount} of {status.maxRoutes} routes {local ? "are included in live checks" : "are checked automatically"}.{" "}
          {local ? <>Live traffic times load when you open this page and refresh every minute while it's in front of you. Routes
          with live checks off show an estimate.</> : <>Routes marked automatic get a live TomTom traffic check every {status.checkEveryMins} minutes inside their leave window,
          and every minute while this page is open and in front of you. Other routes show an estimate.</>}
        </p>
        <p>
          Tram times come from TfGM's timetable ({status.timetable?.from} to {status.timetable?.to}). The wait is half the gap between
          suitable trams, and you get off at whichever stop is quickest to walk from. Costs are fuel at your mpg plus the Metrolink contactless daily cap, or parking if you drive.
        </p>
        <p>
          The trip home is an estimate for leaving at the start of each route's home window (or now, inside it): walk to
          whichever stop is quickest, a direct tram back to the park and ride where you left the car, then drive home
          without live traffic. Ranking and the daily fare count both trips.
        </p>
        {local && (
          <p>
            Your home and routes are saved in this browser only. Live checks run while this page is open; automatic
            background checks and sign-in on other devices will come with accounts.
          </p>
        )}
      </details>

      {modal === "home" && <HomeModal profile={status.profile} onClose={() => setModal(status.profile?.home_lat == null ? "home" : null)} onSaved={saved} />}
      {modal === "add" && <AddRouteModal status={status} activeCount={activeCount} onClose={() => setModal(null)} onSaved={saved} />}
      {modal === "auto" && <AutoRoutesModal status={status} onClose={() => setModal(null)} onSaved={saved} />}
      {modal?.edit && <EditRouteModal route={modal.edit} activeCount={activeCount} max={status.maxRoutes} onClose={() => setModal(null)} onSaved={saved} />}
    </Freshness.Provider>
  );
}

// Live check from this browser: skips routes checked in the last minute (another tab may have just done it),
// then keeps the new readings.
async function checkLocal() {
  const d = store.localData(), since = Date.now() - EXTRAS.liveReuseSecs * 1000;
  const fresh = new Set(d.readings.filter((r) => Date.parse(r.taken_at) >= since && !r.flags.includes("e")).map((r) => r.route_id));
  const todo = d.routes.filter((r) => r.active && !fresh.has(r.id));
  if (!todo.length) return;
  const r = await post("/me/live-checks", { profile: d.profile, routes: todo });
  store.addReadings(r.rows || []);
}

function Header({ email, onSettings }) {
  return (
    <header className="topbar">
      <span className="wordmark"><i aria-hidden="true" />Commute Planner</span>
      {onSettings && (
        <nav>
          <button className="ghost sm" onClick={onSettings}>Settings</button>
          {email && <form action="/auth/signout" method="post" onSubmit={store.forgetRefresh}><button className="ghost sm" title={email}>Sign out</button></form>}
        </nav>
      )}
    </header>
  );
}

function groupByDest(items) {
  const m = new Map();
  for (const it of items) {
    const r = it.route, key = `${r.dest_label}|${r.dest_lat.toFixed(4)}|${r.dest_lon.toFixed(4)}`;
    if (!m.has(key)) m.set(key, { key, label: r.dest_label, items: [] });
    m.get(key).items.push(it);
  }
  for (const g of m.values()) g.items.sort((a, b) => (a.journey?.score ?? 1e9) - (b.journey?.score ?? 1e9));
  return [...m.values()];
}

function DestGroup({ group, onEdit }) {
  const usable = group.items.filter((i) => i.journey && i.journey.totalMins != null && !i.journey.parkingFull && !i.journey.noReturn);
  const best = usable[0]?.route.id;
  const both = (j) => j.dayMins ?? j.totalMins; // there and back when the trip home is known
  const fastest = usable.reduce((a, b) => (!a || both(b.journey) < both(a.journey) ? b : a), null)?.route.id;
  const cheapest = usable.reduce((a, b) => (!a || b.journey.cost.total < a.journey.cost.total ? b : a), null)?.route.id;
  const max = Math.max(1, ...usable.flatMap((i) => [i.journey.totalMins, i.journey.return?.totalMins || 0]));
  return (
    <section className="group">
      <div className="group-head">
        <h2>To {group.label}</h2>
        <span className="muted small">{group.items.length} option{group.items.length === 1 ? "" : "s"}, best first</span>
      </div>
      {group.items.map((it) => (
        <RouteCard key={it.route.id} item={it} max={max} onEdit={() => onEdit(it.route)}
          tags={[it.route.id === best && usable.length > 1 && ["best", "Best"], it.route.id === fastest && usable.length > 1 && ["plain", "Fastest"],
            it.route.id === cheapest && usable.length > 1 && ["plain", "Cheapest"]].filter(Boolean)} />
      ))}
    </section>
  );
}

function RouteCard({ item, tags, max, onEdit }) {
  const { route, journey: j, live, takenAt, name } = item;
  const local = useContext(Local);
  const { fresh, refreshedAt, refreshing } = useContext(Freshness);
  const [open, setOpen] = useState(false);
  // Flashing green while this route's live time came from the latest refresh; orange with its time once it's older.
  const current = live && fresh && refreshedAt - Date.parse(takenAt) < 2 * REFRESH_MS;
  // A spinner replaces the dot while a refresh is fetching this route's live time.
  const loading = refreshing && route.active;
  const t = j?.tram && j.tram.alight ? j.tram : null;
  const pct = (m) => `${(m / max) * 100}%`;
  const legs = !j || j.totalMins == null ? [] : [
    ["seg-drive", "Drive", j.driveMins, j.delayMins ? <span className="delay"> (+{j.delayMins} traffic)</span> : null],
    ["seg-wait", t ? "Park and wait" : "Park", j.parkMins + (t?.waitMins || 0), t ? <span className="extra"> (every {t.headwayMins})</span> : null],
    t && ["seg-tram", "Tram", t.tramMins, <span className="extra" key="to"> to {t.alight}</span>],
    ["seg-walk", "Walk", t ? t.walkMins : j.walkMins || 0, null],
  ].filter(Boolean);
  const back = j?.return;
  const bt = back?.tram?.from ? back.tram : null;
  const backLegs = !back || back.totalMins == null ? [] : [
    ["seg-walk", "Walk", bt ? bt.walkMins : back.walkMins || 0, bt ? <span className="extra"> to {bt.from}</span> : null],
    bt && ["seg-wait", "Wait", bt.waitMins, <span className="extra" key="w"> (every {bt.headwayMins})</span>],
    bt && ["seg-tram", "Tram", bt.tramMins, <span className="extra" key="to"> to {bt.alight}</span>],
    ["seg-drive", "Drive home", back.parkMins + back.driveMins, null],
  ].filter(Boolean);
  return (
    <article className={`card route${tags.some((x) => x[1] === "Best") ? " best" : ""}${!route.active ? " dim" : ""}`}>
      <div className="route-main">
        <div>
          <span className="name">{route.mode === "drive" ? "Drive all the way" : `Park at ${name}`}</span>
          {!!tags.length && <span className="tags">{tags.map(([c, l]) => <span key={l} className={`tag ${c}`}>{l}</span>)}</span>}
          <div className="meta">Leave {hhmm(route.leave_from)}–{hhmm(route.leave_to)}{route.return_from ? `, back ${hhmm(route.return_from)}–${hhmm(route.return_to)}` : ""} · {daysText(route.days)} · {route.active ? (local ? "live checks on" : "automatic") : "paused"}</div>
        </div>
        <div className="figure">
          <div className="total">{j?.totalMins ?? "–"}<small>min</small></div>
          {back?.totalMins != null && <div className="cost">{back.totalMins} min back</div>}
          {j?.cost && <div className="cost">{money(j.cost.total)} a day</div>}
        </div>
      </div>
      <div className="route-body">
        {legs.length > 0 && (
          <>
            <div className="bar" aria-hidden="true">
              {legs.map(([c, l, m]) => <span key={l} className={c} style={{ width: pct(m) }} />)}
              <span className="rest" />
            </div>
            <div className="legs">
              {legs.map(([c, l, m, extra]) => <span key={l}><i className={c} />{l} {m} min{extra}</span>)}
            </div>
          </>
        )}
        {j && j.totalMins == null && <div className="legs">Drive {j.driveMins} min · {j.noTrams ? "no trams around this time" : "no tram time available"}</div>}
        {backLegs.length > 0 && (
          <div className="back">
            <div className="back-head">Home, leaving at {back.leaveAt}: {back.totalMins} min, home by {back.homeAt} <span className="extra">(estimate)</span></div>
            <div className="bar" aria-hidden="true">
              {backLegs.map(([c, l, m]) => <span key={l} className={c} style={{ width: pct(m) }} />)}
              <span className="rest" />
            </div>
            <div className="legs">
              {backLegs.map(([c, l, m, extra]) => <span key={l}><i className={c} />{l} {m} min{extra}</span>)}
            </div>
          </div>
        )}
        {j?.noReturn && <div className="warn-text">No direct tram back to {name} around {back?.leaveAt}, so your car would be stranded</div>}
        {!j && <div className="muted small">Add your home address to see times.</div>}
        {j?.cost && (
          <div className="costline">
            Fuel {money(j.cost.fuel)}{j.cost.tram ? ` · tram ${money(j.cost.tram)} (zones ${j.cost.zones})` : ""}{j.cost.parking ? ` · parking ${money(j.cost.parking)}` : ""}
          </div>
        )}
        {j?.parkingFull && <div className="warn-text">Car park likely full by {j.parkingFullBy} on weekdays</div>}
        {(t?.borrowed || bt?.borrowed) && <div className="warn-text">Tram times are from an earlier week (timetable needs updating)</div>}
      </div>
      {open && <Details route={route} journey={j} />}
      <div className="route-foot">
        <span className={`status${!j || !live ? "" : current ? " live" : " stale"}${loading ? " loading" : ""}`} aria-busy={loading}>
          {!j ? "No times yet" : !live ? "Estimate" : current ? "Live" : `Last refreshed ${clock(takenAt)}`}
        </span>
        <div className="row">
          <button className="ghost sm" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide details" : "Trams and best time"}</button>
          <button className="ghost sm" onClick={onEdit}>Edit</button>
        </div>
      </div>
    </article>
  );
}

function Details({ route, journey }) {
  const local = useContext(Local);
  const [h, setH] = useState(null);
  useEffect(() => {
    const req = local ? post(`/me/routes/${route.id}/history`, { route, readings: store.localData().readings.filter((r) => r.route_id === route.id) })
      : api(`/me/routes/${route.id}/history`);
    req.then(setH).catch((e) => setH({ error: e.message }));
  }, [route.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const t = journey?.tram?.departures ? journey.tram : null;
  const b = journey?.return?.tram?.departures?.length ? journey.return.tram : null;
  return (
    <div className="details">
      {t && (
        <>
          <h3>Next trams from {t.from}</h3>
          <div>
            {t.departures.map((d, i) => (
              <div className="dep" key={i}>
                <strong>{d.time}</strong>
                <span className="line"><span className="dot" style={{ background: d.colour }} /><span>{d.line} <span className="muted">to {d.to}</span></span></span>
                <span className="muted">{d.alight} · {d.tramMins} min</span>
              </div>
            ))}
          </div>
        </>
      )}
      {b && (
        <>
          <h3>Trams back to {b.alight} from {b.from}, after {journey.return.leaveAt}</h3>
          <div>
            {b.departures.map((d, i) => (
              <div className="dep" key={i}>
                <strong>{d.time}</strong>
                <span className="line"><span className="dot" style={{ background: d.colour }} /><span>{d.line} <span className="muted">to {d.to}</span></span></span>
                <span className="muted">{d.tramMins} min</span>
              </div>
            ))}
          </div>
        </>
      )}
      <h3>Best time to leave</h3>
      {!h ? <p className="muted small">Loading…</p> : h.error ? <p className="err small">{h.error}</p> : !h.slots.length ? (
        <p className="muted small">{local ? "Builds up from your live checks in this browser during your leave window."
          : "Builds up from the automatic live checks in your leave window. Check back after the first morning."}</p>
      ) : (
        <table>
          <thead><tr><th>Leave</th><th>Typical</th><th>Arrive</th><th>Mornings</th></tr></thead>
          <tbody>{h.slots.map((s) => (
            <tr key={s.slot} className={s.slot === h.best ? "top" : ""}><td>{s.slot}</td><td>{s.typicalMins} min</td><td>{s.arrive}</td><td>{s.mornings}</td></tr>
          ))}</tbody>
        </table>
      )}
    </div>
  );
}

function Legend() {
  return (
    <div className="legend">
      {[["seg-drive", "Drive"], ["seg-wait", "Park and wait"], ["seg-tram", "Tram"], ["seg-walk", "Walk"]].map(([c, l]) => (
        <span key={l}><i className={c} />{l}</span>
      ))}
    </div>
  );
}

function Modal({ title, step, children, actions, onClose }) {
  useEffect(() => {
    const k = (e) => e.key === "Escape" && onClose?.();
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <div>{step && <div className="step">{step}</div>}<h2>{title}</h2></div>
          {onClose && <button className="ghost sm" onClick={onClose}>Close</button>}
        </div>
        <div className="modal-body">{children}</div>
        {actions && <div className="modal-actions">{actions}</div>}
      </div>
    </div>
  );
}

function AddressSearch({ label, placeholder, onPick, autoFocus }) {
  const [q, setQ] = useState("");
  const [state, setState] = useState({ busy: false, results: null, error: null });
  async function search(e) {
    e?.preventDefault();
    setState({ busy: true, results: null, error: null });
    try { const r = await api(`/places?q=${encodeURIComponent(q.trim())}`); setState({ busy: false, results: r.results, error: null }); }
    catch (err) { setState({ busy: false, results: null, error: err.message }); }
  }
  return (
    <form onSubmit={search}>
      <label htmlFor="addr">{label}</label>
      <div className="search">
        <input id="addr" value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} autoFocus={autoFocus} autoComplete="off" />
        <button disabled={state.busy || q.trim().length < 3}>{state.busy ? "Searching…" : "Search"}</button>
      </div>
      {state.error && <p className="err small">{state.error}</p>}
      {state.results && (state.results.length ? (
        <div className="results">
          {state.results.map((r, i) => (
            <button type="button" className="result" key={i} onClick={() => onPick(r)}>{r.label}</button>
          ))}
        </div>
      ) : <p className="hint">No matches in Greater Manchester. Try a postcode.</p>)}
    </form>
  );
}

function HomeModal({ profile, onClose, onSaved }) {
  const [pick, setPick] = useState(profile?.home_lat != null ? { label: profile.home_label, lat: profile.home_lat, lon: profile.home_lon } : null);
  const [mpg, setMpg] = useState(profile?.mpg ?? 30);
  const [err, setErr] = useState(null);
  const first = profile?.home_lat == null;
  const local = useContext(Local);
  async function save() {
    const values = { home_label: pick.label, home_lat: pick.lat, home_lon: pick.lon, mpg: Number(mpg) || 30 };
    if (local) { store.saveProfile(values); return onSaved(); }
    try { await send("PATCH", "/me/profile", values); onSaved(); } catch (e) { setErr(e.message); }
  }
  return (
    <Modal title={first ? "Where do you start from?" : "Settings"} step={first ? "Step 1 of 2" : null} onClose={first ? null : onClose}
      actions={<><span className="muted small">{first ? "Next: add where you're going" : ""}</span><button className="primary" disabled={!pick} onClick={save}>{first ? "Save and continue" : "Save"}</button></>}>
      {first && <p className="modal-intro">We use your home address to work out drive times to each park and ride. {local ? "It's saved in this browser only." : "Only you can see it."}</p>}
      {pick ? (
        <><div className="label">Home</div><div className="picked"><span>{pick.label}</span><button className="link small" onClick={() => setPick(null)}>Change</button></div></>
      ) : <AddressSearch label="Home address or postcode" placeholder="e.g. M2 5PD" onPick={setPick} autoFocus />}
      <label htmlFor="mpg">Fuel economy</label>
      <div className="row" style={{ flexWrap: "nowrap" }}>
        <input id="mpg" type="number" min="5" max="150" value={mpg} onChange={(e) => setMpg(e.target.value)} style={{ maxWidth: 100 }} />
        <span className="muted small">miles per gallon</span>
      </div>
      <p className="hint">Used for fuel costs. 30 mpg is a typical petrol car.</p>
      {err && <p className="err small">{err}</p>}
    </Modal>
  );
}

function DayPicker({ days, setDays }) {
  return (
    <div className="days">
      {DAY_NAMES.map((n, i) => (
        <label key={n}><input type="checkbox" checked={days.includes(i + 1)} onChange={(e) => setDays(e.target.checked ? [...days, i + 1].sort() : days.filter((d) => d !== i + 1))} />{n}</label>
      ))}
    </div>
  );
}

function AddRouteModal({ status, activeCount, onClose, onSaved }) {
  const [dest, setDest] = useState(null);
  const [from, setFrom] = useState("07:00");
  const [to, setTo] = useState("08:30");
  const [backFrom, setBackFrom] = useState(EXTRAS.returnFrom);
  const [backTo, setBackTo] = useState(EXTRAS.returnTo);
  const [days, setDays] = useState([1, 2, 3, 4, 5]);
  const [parking, setParking] = useState("0");
  const [opts, setOpts] = useState(null);
  const [chosen, setChosen] = useState([]);
  const [showAll, setShowAll] = useState(false);
  const [state, setState] = useState({ busy: false, error: null });
  const local = useContext(Local);
  const slots = Math.max(0, status.maxRoutes - activeCount);
  const optKey = (o) => o.stop_id || "drive";

  async function generate() {
    setState({ busy: true, error: null });
    try {
      const p = status.profile;
      const q = new URLSearchParams({ from: `${p.home_lat},${p.home_lon}`, to: `${dest.lat},${dest.lon}`, leave: from, return: backFrom, days: days.join(","), parking: String(Number(parking) || 0), mpg: String(p.mpg || 30) });
      const r = await api(`/journeys?${q}`);
      setOpts(r.options);
      setChosen(r.options.filter((o) => o.totalMins != null && !o.parkingFull).slice(0, Math.max(1, Math.min(slots, 2))).map(optKey));
      setState({ busy: false, error: null });
    } catch (e) { setState({ busy: false, error: e.message }); }
  }
  async function save() {
    setState({ busy: true, error: null });
    const rows = opts.filter((o) => chosen.includes(optKey(o))).map((o, i) => ({
      dest_label: dest.label, dest_lat: dest.lat, dest_lon: dest.lon,
      mode: o.kind === "drive" ? "drive" : "park_ride", stop_id: o.kind === "drive" ? null : o.stop_id,
      parking_cost: o.kind === "drive" ? Number(parking) || 0 : 0,
      leave_from: from, leave_to: to, return_from: backFrom, return_to: backTo, days, active: i < slots,
    }));
    if (local) {
      try { store.addRoutes(rows, status.maxRoutes); return onSaved(); }
      catch (e) { return setState({ busy: false, error: friendly(e, local) }); }
    }
    try { await post("/me/routes", { routes: rows }); onSaved(); } catch (e) { setState({ busy: false, error: friendly(e) }); }
  }
  const valid = dest && days.length && from <= to && backFrom <= backTo;
  const shown = opts ? (showAll ? opts : opts.slice(0, 6)) : [];

  const first = !status.routes.length;
  const actions = opts ? (
    <>
      <button onClick={() => setOpts(null)}>Back</button>
      <button className="primary" disabled={!chosen.length || state.busy} onClick={save}>Save {chosen.length} route{chosen.length === 1 ? "" : "s"}</button>
    </>
  ) : dest ? (
    <>
      <span className="muted small">{!days.length ? "Pick at least one day" : from > to || backFrom > backTo ? "A time window ends before it starts" : ""}</span>
      <button className="primary" disabled={!valid || state.busy} onClick={generate}>{state.busy ? "Working it out…" : "Show route options"}</button>
    </>
  ) : null;

  return (
    <Modal title={opts ? "Choose routes to track" : "Add a route"} step={first && status.profile?.home_lat != null ? "Step 2 of 2" : null}
      onClose={first ? null : onClose} actions={actions}>
      {!opts && (!dest ? (
        <AddressSearch label="Where are you going?" placeholder="Workplace address or postcode" onPick={(d) => { setDest(d); setOpts(null); }} autoFocus />
      ) : (
        <><div className="label">Destination</div><div className="picked"><strong>{dest.label}</strong><button className="link small" onClick={() => { setDest(null); setOpts(null); }}>Change</button></div></>
      ))}
      {dest && !opts && (
        <>
          <div className="field-row">
            <div><label htmlFor="from">Leave between</label><input id="from" type="time" value={from} onChange={(e) => { setFrom(e.target.value); setOpts(null); }} /></div>
            <div><label htmlFor="to">and</label><input id="to" type="time" value={to} onChange={(e) => setTo(e.target.value)} /></div>
          </div>
          <div className="field-row">
            <div><label htmlFor="bfrom">Head home between</label><input id="bfrom" type="time" value={backFrom} onChange={(e) => { setBackFrom(e.target.value); setOpts(null); }} /></div>
            <div><label htmlFor="bto">and</label><input id="bto" type="time" value={backTo} onChange={(e) => setBackTo(e.target.value)} /></div>
          </div>
          <p className="hint">Park and ride brings you back to the same stop for your car, so the trip home counts too.</p>
          <div className="label">Days</div>
          <DayPicker days={days} setDays={(d) => { setDays(d); setOpts(null); }} />
          <label htmlFor="parking">Parking if you drive all the way</label>
          <div className="row" style={{ flexWrap: "nowrap" }}>
            <div className="input-prefix"><span>£</span><input id="parking" type="number" min="0" step="0.5" value={parking} onChange={(e) => { setParking(e.target.value); setOpts(null); }} /></div>
            <span className="muted small">a day</span>
          </div>
          {state.error && <p className="err small" style={{ marginTop: 12 }}>{state.error}</p>}
        </>
      )}
      {opts && (
        <>
          <p className="modal-intro">
            To <strong style={{ color: "var(--ink)" }}>{dest.label}</strong>, leaving at {from} and heading home at {backFrom}. These are estimates
            without live traffic, best overall first, counting both trips.
          </p>
          <div className="options-head">
            <span className="label" style={{ margin: 0 }}>{opts.length} options</span>
            <span className="muted small">{slots ? `${slots} can be checked ${local ? "live" : "automatically on your plan"}` : "At your limit, so new routes start paused"}</span>
          </div>
          <div className="choices">
            {shown.map((o, i) => {
              const k = optKey(o), on = chosen.includes(k);
              return (
                <label className="choice" key={k}>
                  <input type="checkbox" checked={on} onChange={(e) => setChosen(e.target.checked ? [...chosen, k] : chosen.filter((x) => x !== k))} />
                  <span className="title"><span className="rank">{i + 1}</span>{o.kind === "drive" ? "Drive all the way" : `Park at ${o.name}`}{o.unofficial ? <span className="tag est" style={{ marginLeft: 8 }}>Unofficial</span> : null}</span>
                  <span className="mins">{o.totalMins == null ? "No trams" : o.return?.totalMins != null ? `${o.totalMins} + ${o.return.totalMins} min` : `${o.totalMins} min`}</span>
                  <span className="desc">
                    {o.tram?.alight ? `Drive ${o.driveMins} · tram ${o.tram.tramMins} to ${o.tram.alight}, every ${o.tram.headwayMins} · walk ${o.tram.walkMins}` : o.kind === "drive" ? `Drive ${o.driveMins} · park · walk ${o.walkMins}` : "No useful tram from here at that time"}
                    {o.return?.tram?.from ? ` · back from ${o.return.tram.from}` : ""}
                    {o.cost ? ` · ${money(o.cost.total)} a day` : ""}{o.parkingFull ? " · car park usually full by then" : ""}{o.noReturn ? " · no direct tram back then" : ""}
                  </span>
                </label>
              );
            })}
          </div>
          {!showAll && opts.length > 6 && <button className="link small" style={{ marginTop: 10 }} onClick={() => setShowAll(true)}>Show all {opts.length} options</button>}
          {chosen.length > slots && <p className="warn-text">{chosen.length - slots} will be saved paused ({local ? `live checks cover ${status.maxRoutes} routes` : `your plan checks ${status.maxRoutes} automatically`}).</p>}
          {state.error && <p className="err small">{state.error}</p>}
        </>
      )}
    </Modal>
  );
}

function EditRouteModal({ route, activeCount, max, onClose, onSaved }) {
  const [from, setFrom] = useState(hhmm(route.leave_from));
  const [to, setTo] = useState(hhmm(route.leave_to));
  const [backFrom, setBackFrom] = useState(hhmm(route.return_from) || EXTRAS.returnFrom);
  const [backTo, setBackTo] = useState(hhmm(route.return_to) || EXTRAS.returnTo);
  const [days, setDays] = useState(route.days);
  const [parking, setParking] = useState(String(route.parking_cost ?? 0));
  const [active, setActive] = useState(route.active);
  const [err, setErr] = useState(null);
  const local = useContext(Local);
  async function save() {
    const patch = { leave_from: from, leave_to: to, return_from: backFrom, return_to: backTo, days, parking_cost: Number(parking) || 0, ...(active !== route.active && { active }) };
    if (local) {
      try { store.updateRoute(route.id, patch, max); return onSaved(); } catch (e) { return setErr(friendly(e, local)); }
    }
    try { await send("PATCH", `/me/routes/${route.id}`, patch); onSaved(); } catch (e) { setErr(friendly(e)); }
  }
  async function remove() {
    if (!window.confirm("Delete this route and its history?")) return;
    if (local) { store.deleteRoute(route.id); return onSaved(); }
    try { await api(`/me/routes/${route.id}`, { method: "DELETE" }); onSaved(); } catch (e) { setErr(e.message); }
  }
  return (
    <Modal title="Edit route" onClose={onClose}
      actions={<><button className="ghost danger" style={{ marginLeft: -10 }} onClick={remove}>Delete route</button>
        <div className="row"><button onClick={onClose}>Cancel</button><button className="primary" disabled={!days.length || from > to || backFrom > backTo} onClick={save}>Save</button></div></>}>
      <p className="modal-intro">{route.mode === "drive" ? "Drive all the way" : "Park and ride"} to {route.dest_label}</p>
      <div className="field-row">
        <div><label htmlFor="efrom">Leave between</label><input id="efrom" type="time" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div><label htmlFor="eto">and</label><input id="eto" type="time" value={to} onChange={(e) => setTo(e.target.value)} /></div>
      </div>
      <div className="field-row">
        <div><label htmlFor="ebfrom">Head home between</label><input id="ebfrom" type="time" value={backFrom} onChange={(e) => setBackFrom(e.target.value)} /></div>
        <div><label htmlFor="ebto">and</label><input id="ebto" type="time" value={backTo} onChange={(e) => setBackTo(e.target.value)} /></div>
      </div>
      <div className="label">Days</div>
      <DayPicker days={days} setDays={setDays} />
      {route.mode === "drive" && (
        <>
          <label htmlFor="epark">Parking</label>
          <div className="row" style={{ flexWrap: "nowrap" }}>
            <div className="input-prefix"><span>£</span><input id="epark" type="number" min="0" step="0.5" value={parking} onChange={(e) => setParking(e.target.value)} /></div>
            <span className="muted small">a day</span>
          </div>
        </>
      )}
      <label className="toggle">
        <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> {local ? "Include in live checks" : "Check automatically"}
        <span className="muted small">({route.active ? activeCount : activeCount + 1} of {max})</span>
      </label>
      {err && <p className="err small">{err}</p>}
    </Modal>
  );
}

// Choose which routes are checked automatically, all in one place. New routes are automatic while the plan has room,
// and routes paused only because it was full turn back on when a slot frees up; a route switched off here stays off.
function AutoRoutesModal({ status, onClose, onSaved }) {
  const local = useContext(Local);
  const max = status.maxRoutes;
  const [on, setOn] = useState(() => new Set(status.routes.filter((x) => x.route.active).map((x) => x.route.id)));
  const [state, setState] = useState({ busy: false, error: null });
  const groups = groupByDest(status.routes);
  const toggle = (id) => setOn((prev) => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });

  async function save() {
    setState({ busy: true, error: null });
    // Switch routes off before switching others on, so the plan's limit is never exceeded on the way.
    const changes = status.routes.filter((x) => x.route.active !== on.has(x.route.id))
      .sort((a, b) => Number(on.has(a.route.id)) - Number(on.has(b.route.id)));
    try {
      for (const x of changes) {
        const active = on.has(x.route.id);
        if (local) store.updateRoute(x.route.id, { active }, max);
        else await send("PATCH", `/me/routes/${x.route.id}`, { active });
      }
      onSaved();
    } catch (e) { setState({ busy: false, error: friendly(e, local) }); }
  }

  return (
    <Modal title={local ? "Live checks" : "Automatic checks"} onClose={onClose}
      actions={<><span className="muted small">{on.size} of {max} on</span>
        <div className="row"><button onClick={onClose}>Cancel</button><button className="primary" disabled={state.busy} onClick={save}>{state.busy ? "Saving…" : "Save"}</button></div></>}>
      <p className="modal-intro">
        {local ? "Routes with live checks on get live traffic times while this page is open." : "Automatic routes get live traffic times in their leave window and while this page is open."}{" "}
        Others show an estimate. Your plan covers {max}.
      </p>
      {groups.map((g) => (
        <div key={g.key} style={{ marginTop: 16 }}>
          <div className="label">To {g.label}</div>
          <div className="choices">
            {g.items.map((x) => {
              const checked = on.has(x.route.id), full = !checked && on.size >= max;
              return (
                <label className="choice" key={x.route.id} style={full ? { opacity: 0.55, cursor: "not-allowed" } : null}>
                  <input type="checkbox" checked={checked} disabled={full} onChange={() => toggle(x.route.id)} />
                  <span className="title">{x.route.mode === "drive" ? "Drive all the way" : `Park at ${x.name}`}</span>
                  <span className="mins">{x.journey?.totalMins != null ? `${x.journey.totalMins} min` : ""}</span>
                  <span className="desc">Leave {hhmm(x.route.leave_from)}–{hhmm(x.route.leave_to)}{x.route.return_from ? `, back ${hhmm(x.route.return_from)}` : ""} · {daysText(x.route.days)}</span>
                </label>
              );
            })}
          </div>
        </div>
      ))}
      {on.size >= max && status.routes.length > max && <p className="warn-text">That's all {max} your plan covers. Untick one to choose another.</p>}
      {state.error && <p className="err small">{state.error}</p>}
    </Modal>
  );
}
