"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser.js";
import * as store from "@/lib/local-store.js";

// True in no-database mode: no sign-in, and this browser keeps the data (lib/local-store.js).
const Local = createContext(false);
const post = (path, body) => api(path, { method: "POST", body: JSON.stringify(body) });

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const hhmm = (t) => String(t || "").slice(0, 5);
const money = (n) => `£${Number(n || 0).toFixed(2)}`;
const daysText = (days) => {
  const d = [...days].sort();
  if (d.join() === "1,2,3,4,5") return "Mon–Fri";
  if (d.length === 7) return "Every day";
  return d.map((x) => DAY_NAMES[x - 1]).join(", ");
};
async function api(path, opts = {}) {
  const r = await fetch(path, { ...opts, headers: { "Content-Type": "application/json", ...(opts.headers || {}) } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `Request failed (${r.status})`);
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
  const [modal, setModal] = useState(null); // "home" | "add" | { edit: route }
  const [checking, setChecking] = useState(false);
  const [note, setNote] = useState(null);

  const load = useCallback(async () => {
    try {
      if (local) {
        const d = store.localData();
        setStatus(await post("/api/status", { profile: d.profile, routes: d.routes, recent: d.readings.slice(-200) }));
      } else setStatus(await api("/api/status"));
      setError(null);
    } catch (e) { setError(e.message); }
  }, [local]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!status || modal) return;
    if (status.profile?.home_lat == null) setModal("home");
    else if (!status.routes.length) setModal("add");
  }, [status]); // eslint-disable-line react-hooks/exhaustive-deps

  async function checkNow() {
    setChecking(true); setNote(null);
    try {
      if (local) await checkLocal(setNote);
      else { const r = await api("/api/check", { method: "POST" }); if (r.note) setNote(r.note); }
      await load();
    } catch (e) { setNote(e.message); }
    setChecking(false);
  }

  if (error) return <><Header /><p className="err">{error}</p><button onClick={load}>Try again</button></>;
  if (!status) return <><Header /><p className="muted">Loading…</p></>;
  const activeCount = status.routes.filter((r) => r.route.active).length;
  const groups = groupByDest(status.routes);

  return (
    <>
      <Header email={status.email} onSettings={() => setModal("home")} />
      {status.profile?.home_label && <p className="sub">From {status.profile.home_label}</p>}
      <div className="spread" style={{ marginBottom: 12 }}>
        <span className="muted small">{activeCount} of {status.maxRoutes} routes {local ? "included in live checks" : "checked automatically"}</span>
        <div className="row">
          <button onClick={checkNow} disabled={checking || !status.routes.length}>{checking ? "Checking…" : "Check live now"}</button>
          <button className="primary" onClick={() => setModal("add")}>Add route</button>
        </div>
      </div>
      {note && <p className="muted small">{note}</p>}
      {groups.map((g) => <DestGroup key={g.key} group={g} onEdit={(route) => setModal({ edit: route })} />)}
      {!status.routes.length && <div className="card"><p>No routes yet.</p><button className="primary" onClick={() => setModal("add")}>Add your first route</button></div>}
      <Legend />
      {local && (
        <p className="note">
          Your home and routes are saved in this browser only. Live checks run when you press Check live now; automatic
          background checks and sign-in on other devices will come with accounts.
        </p>
      )}
      <p className="note">
        {local ? "Times show an estimate until you press Check live now." : <>Routes marked automatic get a live TomTom traffic check every {status.checkEveryMins} minutes inside their leave window. Other times show an estimate
        until you press Check live now.</>} Tram times come from TfGM's timetable ({status.timetable?.from} to {status.timetable?.to}): the wait is half the gap between
        suitable trams, and you get off at whichever stop is quickest to walk from. Costs: fuel at your mpg plus the Metrolink contactless daily cap, or parking if you drive.
      </p>

      {modal === "home" && <HomeModal profile={status.profile} onClose={() => setModal(status.profile?.home_lat == null ? "home" : null)} onSaved={async () => { setModal(null); await load(); }} />}
      {modal === "add" && <AddRouteModal status={status} activeCount={activeCount} onClose={() => setModal(null)} onSaved={async () => { setModal(null); await load(); }} />}
      {modal?.edit && <EditRouteModal route={modal.edit} activeCount={activeCount} max={status.maxRoutes} onClose={() => setModal(null)} onSaved={async () => { setModal(null); await load(); }} />}
    </>
  );
}

// Live check from this browser: skips routes checked in the last few minutes, then keeps the new readings.
async function checkLocal(setNote) {
  const d = store.localData(), since = Date.now() - 5 * 60000;
  const fresh = new Set(d.readings.filter((r) => Date.parse(r.taken_at) >= since && !r.flags.includes("e")).map((r) => r.route_id));
  const todo = d.routes.filter((r) => r.active && !fresh.has(r.id));
  if (!d.routes.some((r) => r.active)) return setNote("Only routes with live checks on are checked. Turn one on in Edit.");
  if (!todo.length) return setNote("Checked in the last 5 minutes");
  const r = await post("/api/check", { profile: d.profile, routes: todo });
  store.addReadings(r.rows || []);
  if (r.note) setNote(r.note);
}

function Header({ email, onSettings }) {
  return (
    <div className="spread" style={{ marginBottom: 6 }}>
      <h1>Commute Planner</h1>
      {onSettings && (
        <div className="row small">
          <button className="link" onClick={onSettings}>Settings</button>
          {email && <form action="/auth/signout" method="post"><button className="link" title={email}>Sign out</button></form>}
        </div>
      )}
    </div>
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
  const usable = group.items.filter((i) => i.journey && i.journey.totalMins != null && !i.journey.parkingFull);
  const best = usable[0]?.route.id;
  const fastest = usable.reduce((a, b) => (!a || b.journey.totalMins < a.journey.totalMins ? b : a), null)?.route.id;
  const cheapest = usable.reduce((a, b) => (!a || b.journey.cost.total < a.journey.cost.total ? b : a), null)?.route.id;
  const max = Math.max(1, ...usable.map((i) => i.journey.totalMins));
  return (
    <section style={{ marginBottom: 14 }}>
      <h2>To {group.label}</h2>
      {group.items.map((it) => (
        <RouteCard key={it.route.id} item={it} max={max} onEdit={() => onEdit(it.route)}
          tags={[it.route.id === best && usable.length > 1 && ["", "Best"], it.route.id === fastest && usable.length > 1 && ["plain", "Fastest"],
            it.route.id === cheapest && usable.length > 1 && ["plain", "Cheapest"]].filter(Boolean)} />
      ))}
    </section>
  );
}

function RouteCard({ item, tags, max, onEdit }) {
  const { route, journey: j, live, takenAt, name } = item;
  const local = useContext(Local);
  const [open, setOpen] = useState(false);
  const at = new Date(takenAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });
  const t = j?.tram && j.tram.alight ? j.tram : null;
  const pct = (m) => `${(m / max) * 100}%`;
  return (
    <div className={`card${tags.some((x) => x[1] === "Best") ? " best" : ""}${!route.active ? " dim" : ""}`}>
      <div className="spread">
        <div>
          <span className="name">{route.mode === "drive" ? "Drive all the way" : `Park at ${name}`}</span>
          {tags.map(([c, l]) => <span key={l} className={`tag ${c}`}>{l}</span>)}
          <div className="muted small">
            Leave {hhmm(route.leave_from)}–{hhmm(route.leave_to)} · {daysText(route.days)} · {route.active ? (local ? "live checks on" : "automatic") : "paused"}
          </div>
        </div>
        <div className="total">{j?.totalMins ?? "–"}<small> min</small></div>
      </div>
      {j && j.totalMins != null && (
        <div className="bar">
          <span className="seg-drive" style={{ width: pct(j.driveMins) }} />
          <span className="seg-wait" style={{ width: pct(j.parkMins + (t?.waitMins || 0)) }} />
          {t && <span className="seg-tram" style={{ width: pct(t.tramMins) }} />}
          <span className="seg-walk" style={{ width: pct(t ? t.walkMins : j.walkMins || 0) }} />
        </div>
      )}
      {j ? (
        <div className="small muted">
          <span className={`tag ${live ? "live" : "est"}`} style={{ marginLeft: 0 }}>{live ? `Live ${at}` : "Estimate"}</span>{" "}
          Drive {j.driveMins} min{j.delayMins ? <span className="err"> (+{j.delayMins} traffic)</span> : null} · park {j.parkMins}
          {t ? <> · wait {t.waitMins} (every {t.headwayMins}) · tram {t.tramMins} to {t.alight} · walk {t.walkMins}</> : j.noTrams ? <> · no trams around this time</> : <> · walk {j.walkMins}</>}
        </div>
      ) : <div className="muted small">Add your home address to see times.</div>}
      {j?.cost && (
        <div className="small" style={{ marginTop: 4 }}>
          <strong>{money(j.cost.total)}</strong> a day <span className="muted">· fuel {money(j.cost.fuel)}{j.cost.tram ? ` · tram ${money(j.cost.tram)} (zones ${j.cost.zones})` : ""}{j.cost.parking ? ` · parking ${money(j.cost.parking)}` : ""}</span>
        </div>
      )}
      {j?.parkingFull && <div className="warn-text">Car park likely full by {j.parkingFullBy} on weekdays</div>}
      {t?.borrowed && <div className="warn-text">Tram times are from an earlier week (timetable needs updating)</div>}
      <div className="row small" style={{ marginTop: 8 }}>
        <button className="link" onClick={() => setOpen(!open)}>{open ? "Hide details" : "Trams & best time to leave"}</button>
        <button className="link" onClick={onEdit}>Edit</button>
      </div>
      {open && <Details route={route} journey={j} />}
    </div>
  );
}

function Details({ route, journey }) {
  const local = useContext(Local);
  const [h, setH] = useState(null);
  useEffect(() => {
    const req = local ? post("/api/history", { route, readings: store.localData().readings.filter((r) => r.route_id === route.id) })
      : api(`/api/history?route=${route.id}`);
    req.then(setH).catch((e) => setH({ error: e.message }));
  }, [route.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const t = journey?.tram?.departures ? journey.tram : null;
  return (
    <div style={{ borderTop: "1px solid var(--line)", marginTop: 8, paddingTop: 8 }}>
      {t && (
        <>
          <div className="muted small" style={{ marginBottom: 4 }}>Next trams from {t.from}</div>
          {t.departures.map((d, i) => (
            <div className="dep" key={i}>
              <strong>{d.time}</strong><span className="dot" style={{ background: d.colour }} />
              <span>{d.line} <span className="muted">to {d.to}</span></span>
              <span className="muted">{d.alight} · {d.tramMins} min</span>
            </div>
          ))}
        </>
      )}
      <div className="muted small" style={{ margin: "10px 0 4px" }}>Best time to leave</div>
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
    <div className="row small muted" style={{ gap: 14, marginTop: 8 }}>
      {[["seg-drive", "Drive"], ["seg-wait", "Park + wait"], ["seg-tram", "Tram"], ["seg-walk", "Walk"]].map(([c, l]) => (
        <span key={l}><i className={c} style={{ display: "inline-block", width: 10, height: 10, borderRadius: 2, marginRight: 4 }} />{l}</span>
      ))}
    </div>
  );
}

function Modal({ title, children, onClose }) {
  useEffect(() => {
    const k = (e) => e.key === "Escape" && onClose?.();
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="spread" style={{ marginBottom: 8 }}><h2 style={{ margin: 0 }}>{title}</h2>{onClose && <button className="link" onClick={onClose}>Close</button>}</div>
        {children}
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
    try { const r = await api(`/api/geocode?q=${encodeURIComponent(q)}`); setState({ busy: false, results: r.results, error: null }); }
    catch (err) { setState({ busy: false, results: null, error: err.message }); }
  }
  return (
    <form onSubmit={search}>
      <label>{label}</label>
      <div className="row" style={{ flexWrap: "nowrap" }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} autoFocus={autoFocus} />
        <button disabled={state.busy || q.trim().length < 3}>{state.busy ? "…" : "Search"}</button>
      </div>
      {state.error && <p className="err small">{state.error}</p>}
      {state.results && (
        <div className="list" style={{ marginTop: 8 }}>
          {state.results.length ? state.results.map((r, i) => (
            <button type="button" className="result" key={i} onClick={() => onPick(r)}>{r.label}</button>
          )) : <p className="muted small">No matches in Greater Manchester. Try a postcode.</p>}
        </div>
      )}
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
    const sb = supabaseBrowser();
    const { data: { user } } = await sb.auth.getUser();
    const { error } = await sb.from("profiles").update(values).eq("user_id", user.id);
    if (error) setErr(error.message); else onSaved();
  }
  return (
    <Modal title={first ? "Where do you start from?" : "Settings"} onClose={first ? null : onClose}>
      {first && <p className="muted small">Your home address is used to work out drive times. {local ? "It's saved in this browser only." : "It's only visible to you."}</p>}
      {pick ? (
        <div className="card spread"><span>{pick.label}</span><button className="link" onClick={() => setPick(null)}>Change</button></div>
      ) : <AddressSearch label="Home address or postcode" placeholder="e.g. M2 5PD" onPick={setPick} autoFocus />}
      <label htmlFor="mpg">Your car's fuel economy (mpg)</label>
      <input id="mpg" type="number" min="5" max="150" value={mpg} onChange={(e) => setMpg(e.target.value)} style={{ maxWidth: 120 }} />
      {err && <p className="err small">{err}</p>}
      <div className="row" style={{ marginTop: 14 }}><button className="primary" disabled={!pick} onClick={save}>Save</button></div>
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
      const r = await post("/api/suggest", { dest, leaveFrom: from, days, parkingCost: Number(parking) || 0, ...(local && { profile: status.profile }) });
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
      leave_from: from, leave_to: to, days, active: i < slots,
    }));
    if (local) {
      try { store.addRoutes(rows, status.maxRoutes); return onSaved(); }
      catch (e) { return setState({ busy: false, error: friendly(e, local) }); }
    }
    const { error } = await supabaseBrowser().from("routes").insert(rows);
    if (error) setState({ busy: false, error: friendly(error) }); else onSaved();
  }
  const valid = dest && days.length && from <= to;
  const shown = opts ? (showAll ? opts : opts.slice(0, 6)) : [];

  return (
    <Modal title="Add a route" onClose={status.routes.length ? onClose : null}>
      {!dest ? (
        <AddressSearch label="Where are you going?" placeholder="Workplace address or postcode" onPick={(d) => { setDest(d); setOpts(null); }} autoFocus />
      ) : (
        <div className="card spread"><span>To <strong>{dest.label}</strong></span><button className="link" onClick={() => { setDest(null); setOpts(null); }}>Change</button></div>
      )}
      {dest && (
        <>
          <div className="row" style={{ flexWrap: "nowrap" }}>
            <div style={{ flex: 1 }}><label htmlFor="from">Leave between</label><input id="from" type="time" value={from} onChange={(e) => { setFrom(e.target.value); setOpts(null); }} /></div>
            <div style={{ flex: 1 }}><label htmlFor="to">and</label><input id="to" type="time" value={to} onChange={(e) => setTo(e.target.value)} /></div>
          </div>
          <label>Which days?</label>
          <DayPicker days={days} setDays={(d) => { setDays(d); setOpts(null); }} />
          <label htmlFor="parking">Parking cost if you drive all the way (£ a day)</label>
          <input id="parking" type="number" min="0" step="0.5" value={parking} onChange={(e) => { setParking(e.target.value); setOpts(null); }} style={{ maxWidth: 120 }} />
          {!opts && <div className="row" style={{ marginTop: 14 }}><button className="primary" disabled={!valid || state.busy} onClick={generate}>{state.busy ? "Working it out…" : "Show route options"}</button></div>}
        </>
      )}
      {opts && (
        <>
          <p className="muted small" style={{ marginTop: 14 }}>
            Estimated for leaving at {from} (no live traffic yet). Pick the routes to track: {slots ? `${slots} can be checked ${local ? "live" : "automatically on your plan"}` : "you're at the limit, so new routes start paused"}.
          </p>
          {shown.map((o) => {
            const k = optKey(o), on = chosen.includes(k);
            return (
              <label className="choice" key={k} style={{ color: "var(--ink)", margin: 0 }}>
                <input type="checkbox" checked={on} onChange={(e) => setChosen(e.target.checked ? [...chosen, k] : chosen.filter((x) => x !== k))} />
                <div style={{ flex: 1 }}>
                  <div className="spread"><strong>{o.kind === "drive" ? "Drive all the way" : `Park at ${o.name}`}{o.unofficial ? <span className="tag est">unofficial</span> : null}</strong><span>{o.totalMins != null ? `~${o.totalMins} min` : "no trams"}</span></div>
                  <div className="muted small">
                    {o.tram?.alight ? `Drive ~${o.driveMins} · tram ${o.tram.tramMins} to ${o.tram.alight} (every ${o.tram.headwayMins}) · walk ${o.tram.walkMins}` : o.kind === "drive" ? `Drive ~${o.driveMins} · park · walk ${o.walkMins}` : "No useful tram from here at that time"}
                    {o.cost ? ` · ${money(o.cost.total)}/day` : ""}{o.parkingFull ? " · car park usually full by then" : ""}
                  </div>
                </div>
              </label>
            );
          })}
          {!showAll && opts.length > 6 && <button className="link small" onClick={() => setShowAll(true)}>Show all {opts.length} options</button>}
          {chosen.length > slots && <p className="warn-text">{chosen.length - slots} will be saved paused ({local ? `live checks cover ${status.maxRoutes} routes` : `your plan checks ${status.maxRoutes} automatically`}).</p>}
          {state.error && <p className="err small">{state.error}</p>}
          <div className="row" style={{ marginTop: 14 }}>
            <button className="primary" disabled={!chosen.length || state.busy} onClick={save}>Save {chosen.length} route{chosen.length === 1 ? "" : "s"}</button>
            <button onClick={() => setOpts(null)}>Back</button>
          </div>
        </>
      )}
    </Modal>
  );
}

function EditRouteModal({ route, activeCount, max, onClose, onSaved }) {
  const [from, setFrom] = useState(hhmm(route.leave_from));
  const [to, setTo] = useState(hhmm(route.leave_to));
  const [days, setDays] = useState(route.days);
  const [parking, setParking] = useState(String(route.parking_cost ?? 0));
  const [active, setActive] = useState(route.active);
  const [err, setErr] = useState(null);
  const local = useContext(Local);
  const sb = useMemo(() => (local ? null : supabaseBrowser()), [local]);
  async function save() {
    const patch = { leave_from: from, leave_to: to, days, parking_cost: Number(parking) || 0, active };
    if (local) {
      try { store.updateRoute(route.id, patch, max); return onSaved(); } catch (e) { return setErr(friendly(e, local)); }
    }
    const { error } = await sb.from("routes").update(patch).eq("id", route.id);
    if (error) setErr(friendly(error)); else onSaved();
  }
  async function remove() {
    if (!window.confirm("Delete this route and its history?")) return;
    if (local) { store.deleteRoute(route.id); return onSaved(); }
    const { error } = await sb.from("routes").delete().eq("id", route.id);
    if (error) setErr(error.message); else onSaved();
  }
  return (
    <Modal title={`Edit route to ${route.dest_label}`} onClose={onClose}>
      <div className="row" style={{ flexWrap: "nowrap" }}>
        <div style={{ flex: 1 }}><label htmlFor="efrom">Leave between</label><input id="efrom" type="time" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div style={{ flex: 1 }}><label htmlFor="eto">and</label><input id="eto" type="time" value={to} onChange={(e) => setTo(e.target.value)} /></div>
      </div>
      <label>Which days?</label>
      <DayPicker days={days} setDays={setDays} />
      {route.mode === "drive" && (<><label htmlFor="epark">Parking cost (£ a day)</label><input id="epark" type="number" min="0" step="0.5" value={parking} onChange={(e) => setParking(e.target.value)} style={{ maxWidth: 120 }} /></>)}
      <label className="row" style={{ color: "var(--ink)", marginTop: 14 }}>
        <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> {local ? "Include in live checks" : "Check automatically"} ({route.active ? activeCount : activeCount + 1} of {max})
      </label>
      {err && <p className="err small">{err}</p>}
      <div className="spread" style={{ marginTop: 14 }}>
        <button className="primary" disabled={!days.length || from > to} onClick={save}>Save</button>
        <button className="link err" onClick={remove}>Delete route</button>
      </div>
    </Modal>
  );
}
