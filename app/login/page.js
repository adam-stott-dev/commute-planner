"use client";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser.js";

export default function Login() {
  const [email, setEmail] = useState("");
  const [state, setState] = useState({ sent: false, error: null, busy: false });
  const [linkError, setLinkError] = useState(false);
  useEffect(() => { setLinkError(new URLSearchParams(window.location.search).has("error")); }, []);

  async function send(e) {
    e.preventDefault();
    setState({ sent: false, error: null, busy: true });
    const { error } = await supabaseBrowser().auth.signInWithOtp({
      email: email.trim(),
      options: { emailRedirectTo: `${window.location.origin}/auth/confirm` },
    });
    setState({ sent: !error, error: error?.message || null, busy: false });
  }

  return (
    <>
      <header className="topbar"><span className="wordmark"><i aria-hidden="true" />Commute Planner</span></header>
      <div className="auth">
        <h1>{state.sent ? "Check your email" : "Sign in"}</h1>
        <p className="sub">The quickest way into work across Greater Manchester: park and ride or drive, compared on live traffic and cost.</p>
        <div className="card">
          {state.sent ? (
            <>
              <p>We've sent a sign-in link to <strong>{email}</strong>. Open it on this device to sign in.</p>
              <button className="link" onClick={() => setState({ sent: false, error: null, busy: false })}>Use a different email</button>
            </>
          ) : (
            <form onSubmit={send}>
              <label htmlFor="email" style={{ marginTop: 0 }}>Email address</label>
              <input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
              <button className="primary" disabled={state.busy}>{state.busy ? "Sending…" : "Email me a sign-in link"}</button>
              {state.error && <p className="err small" style={{ marginTop: 12 }}>{state.error}</p>}
              {linkError && !state.error && <p className="err small" style={{ marginTop: 12 }}>That sign-in link didn't work or has expired. Send a new one.</p>}
              <p className="hint" style={{ marginTop: 14 }}>No password needed. New here? The same link creates your account.</p>
            </form>
          )}
        </div>
      </div>
    </>
  );
}
