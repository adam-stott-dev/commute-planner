"use client";
// Where an AI assistant sends someone to connect it (OAuth, see lib/server/oauth.js): sign in with the usual magic
// link if needed, then approve or cancel. The magic link brings them back here with the request packed into one
// `r` parameter, so the sign-in link can't cut it short.
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser.js";

const pack = (q) => btoa(unescape(encodeURIComponent(q))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unpack = (r) => { try { return decodeURIComponent(escape(atob(r.replace(/-/g, "+").replace(/_/g, "/")))); } catch { return ""; } };

async function api(method, query) {
  const res = await fetch(method === "GET" ? `/api/oauth/authorize?${query}` : "/api/oauth/authorize", {
    method, cache: "no-store",
    headers: method === "POST" ? { "Content-Type": "application/json" } : {},
    body: method === "POST" ? JSON.stringify({ query }) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

export default function Authorize() {
  const [query, setQuery] = useState(null);
  const [info, setInfo] = useState(null); // { client, signedIn, email, deny } or { error }
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const q = params.get("r") ? unpack(params.get("r")) : window.location.search.replace(/^\?/, "");
    setQuery(q);
    if (params.has("error")) setInfo({ error: "That sign-in link didn't work or has expired. Start connecting again from your AI app." });
    else api("GET", q).then(({ body }) => setInfo(body.client ? body : { error: body.error || "Something went wrong." }));
  }, []);

  async function allow() {
    setBusy(true);
    const { status, body } = await api("POST", query);
    if (body.redirect && status === 200) { window.location.href = body.redirect; return; }
    setBusy(false);
    setInfo({ ...info, error: body.error || "Something went wrong. Try again." });
  }

  const name = info?.client?.name || "An AI assistant";
  return (
    <>
      <header className="topbar"><span className="wordmark"><i aria-hidden="true" />Commute Planner</span></header>
      <div className="auth">
        <h1>Connect an AI assistant</h1>
        {!info ? <p className="sub">Loading…</p>
          : info.error && !info.client ? <div className="card"><p className="err">{info.error}</p></div>
          : !info.signedIn ? <SignIn name={name} returnTo={`${window.location.origin}/oauth/authorize?r=${pack(query)}`} />
          : (
            <div className="card">
              <p style={{ marginTop: 0 }}><strong>{name}</strong> wants to use Commute Planner for you.</p>
              <p className="small">It will be able to look up Metrolink stops and departures, and plan journeys across Greater Manchester. It can't see or change your home or saved routes.</p>
              <p className="hint">You'll go back to <strong>{info.client.host}</strong>. Only continue if you started this from your AI app. You can disconnect it any time on the <a href="/docs/api-keys">API keys</a> page.</p>
              {info.error && <p className="err small">{info.error}</p>}
              <button className="primary" style={{ width: "100%", height: 40, marginTop: 8 }} onClick={allow} disabled={busy}>{busy ? "Connecting…" : "Allow"}</button>
              <button style={{ width: "100%", height: 40, marginTop: 8 }} onClick={() => { window.location.href = info.deny; }} disabled={busy}>Cancel</button>
              <p className="hint" style={{ marginTop: 14 }}>Signed in as {info.email}.</p>
            </div>
          )}
      </div>
    </>
  );
}

function SignIn({ name, returnTo }) {
  const [email, setEmail] = useState("");
  const [state, setState] = useState({ sent: false, error: null, busy: false });
  async function send(e) {
    e.preventDefault();
    setState({ sent: false, error: null, busy: true });
    const { error } = await supabaseBrowser().auth.signInWithOtp({ email: email.trim(), options: { emailRedirectTo: returnTo } });
    setState({ sent: !error, error: error?.message || null, busy: false });
  }
  if (state.sent) return <div className="card"><p style={{ margin: 0 }}>We've sent a sign-in link to <strong>{email}</strong>. Open it on this device to finish connecting.</p></div>;
  return (
    <div className="card">
      <p style={{ marginTop: 0 }}>Sign in to connect <strong>{name}</strong>.</p>
      <form onSubmit={send}>
        <label htmlFor="email" style={{ marginTop: 0 }}>Email address</label>
        <input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <button className="primary" disabled={state.busy}>{state.busy ? "Sending…" : "Email me a sign-in link"}</button>
        {state.error && <p className="err small" style={{ marginTop: 12 }}>{state.error}</p>}
        <p className="hint" style={{ marginTop: 14 }}>No password needed. New here? The same link creates your account.</p>
      </form>
    </div>
  );
}
