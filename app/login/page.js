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
      <h1>Commute Planner</h1>
      <p className="sub">The quickest way into work across Greater Manchester: park and ride or drive, with live traffic.</p>
      <div className="card">
        {state.sent ? (
          <>
            <h2>Check your email</h2>
            <p>We've sent a sign-in link to <strong>{email}</strong>. Open it on this device to sign in.</p>
            <button className="link" onClick={() => setState({ sent: false, error: null, busy: false })}>Use a different email</button>
          </>
        ) : (
          <form onSubmit={send}>
            <h2>Sign in or create an account</h2>
            <label htmlFor="email">Email address</label>
            <input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            <div className="row" style={{ marginTop: 12 }}>
              <button className="primary" disabled={state.busy}>{state.busy ? "Sending…" : "Email me a sign-in link"}</button>
            </div>
            {state.error && <p className="err">{state.error}</p>}
            {linkError && !state.error && <p className="err">That sign-in link didn't work or has expired. Send a new one.</p>}
            <p className="muted small">No password needed. We'll email you a link each time you sign in.</p>
          </form>
        )}
      </div>
    </>
  );
}
