"use client";
// The docs site's API keys page: sign in with the same magic link as the app (one shared session), then create, see
// and revoke your own keys. All key work goes through /docs/account/keys on this site.
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser.js";
import { mcpSetup } from "@/lib/mcp/links.js";

const KEYS_URL = "/docs/account/keys";
const field = "w-full rounded-lg border bg-fd-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-fd-ring";
const button = "rounded-lg bg-fd-primary px-4 py-2 text-sm font-medium text-fd-primary-foreground disabled:opacity-50";
const quiet = "rounded-lg border px-3 py-1.5 text-sm hover:bg-fd-accent disabled:opacity-50";
const fmt = (t) => (t ? new Date(t).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "never");

export function ApiKeys({ enabled }) {
  const [session, setSession] = useState(undefined);
  const [linkError, setLinkError] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    const sb = supabaseBrowser();
    if (new URLSearchParams(window.location.search).get("error") === "link") {
      setLinkError(true);
      window.history.replaceState(null, "", window.location.pathname);
    }
    sb.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = sb.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, [enabled]);

  if (!enabled) return <Box>API keys can't be created on this server yet.</Box>;
  if (session === undefined) return <Box>Loading…</Box>;
  return (
    <Box>
      {linkError && !session && <p className="mb-3 text-sm text-fd-error">That sign-in link has expired or was already used. Send a new one.</p>}
      {session ? <Keys email={session.user.email} /> : <SignIn />}
    </Box>
  );
}

function Box({ children }) {
  return <div className="not-prose my-6 rounded-xl border bg-fd-card p-5 text-fd-card-foreground">{children}</div>;
}

function SignIn() {
  const [email, setEmail] = useState("");
  const [state, setState] = useState({ busy: false, sent: false, error: null });
  async function send(e) {
    e.preventDefault();
    setState({ busy: true, sent: false, error: null });
    const { error } = await supabaseBrowser().auth.signInWithOtp({ email: email.trim(), options: { emailRedirectTo: `${window.location.origin}/docs/api-keys` } });
    setState({ busy: false, sent: !error, error: error?.message || null });
  }
  if (state.sent) return <p className="text-sm">Check <strong>{email}</strong> for a sign-in link.</p>;
  return (
    <form onSubmit={send} className="flex flex-col gap-3">
      <label className="text-sm font-medium" htmlFor="api-email">Sign in with your email to manage API keys</label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input id="api-email" type="email" required autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} className={field} />
        <button type="submit" disabled={state.busy} className={button}>{state.busy ? "Sending…" : "Email me a link"}</button>
      </div>
      {state.error && <p className="text-sm text-fd-error">{state.error}</p>}
      <p className="text-xs text-fd-muted-foreground">No password needed. It's the same sign-in as the Commute Planner app.</p>
    </form>
  );
}

function Keys({ email }) {
  const [data, setData] = useState(null);
  const [name, setName] = useState("");
  const [created, setCreated] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState(false);

  async function call(method, { body, id } = {}) {
    const res = await fetch(id ? `${KEYS_URL}?id=${encodeURIComponent(id)}` : KEYS_URL, {
      method, cache: "no-store",
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    // Local scope: only forget this browser's session, never sign the person out on their other devices.
    if (res.status === 401) await supabaseBrowser().auth.signOut({ scope: "local" });
    if (!res.ok) throw new Error(json.error?.message || "Something went wrong. Try again.");
    return json;
  }
  const load = () => call("GET").then(setData).catch((e) => setError(e.message));
  useEffect(() => { load(); }, [email]); // eslint-disable-line react-hooks/exhaustive-deps

  async function create(e) {
    e.preventDefault();
    setBusy(true); setError(null); setCopied(false);
    try {
      const { key } = await call("POST", { body: { name } });
      setCreated(key); setName("");
      await load();
    } catch (err) { setError(err.message); }
    setBusy(false);
  }
  async function revoke(k) {
    if (!window.confirm(`Revoke "${k.name}"? Apps using it will stop working straight away.`)) return;
    setBusy(true); setError(null);
    try { await call("DELETE", { id: k.id }); await load(); } catch (err) { setError(err.message); }
    setBusy(false);
  }
  async function copy() {
    try { await navigator.clipboard.writeText(created); setCopied(true); } catch { /* the key is still selectable */ }
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="text-fd-muted-foreground">Signed in as <strong className="text-fd-foreground">{email}</strong></span>
        <button onClick={() => supabaseBrowser().auth.signOut({ scope: "local" })} className={quiet}>Sign out</button>
      </div>

      {created && (
        <div className="rounded-lg border border-fd-primary/40 bg-fd-primary/5 p-4">
          <p className="mb-2 text-sm font-medium">Your new key. Copy it now: it won't be shown again.</p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <code className="flex-1 select-all break-all rounded-md border bg-fd-background px-3 py-2 text-xs">{created}</code>
            <button onClick={copy} className={quiet}>{copied ? "Copied" : "Copy"}</button>
          </div>
          <ConnectAi apiKey={created} />
        </div>
      )}

      {data && data.keys.length < data.maxKeys && <form onSubmit={create} className="flex flex-col gap-2 sm:flex-row">
        <input required maxLength={80} placeholder="Key name, e.g. My departures board" value={name} onChange={(e) => setName(e.target.value)} className={field} aria-label="Key name" />
        <button type="submit" disabled={busy} className={button}>Create key</button>
      </form>}
      {error && <p className="text-sm text-fd-error">{error}</p>}

      {!data ? <p className="text-sm text-fd-muted-foreground">Loading your keys…</p>
        : !data.keys.length ? <p className="text-sm text-fd-muted-foreground">You don't have any keys yet.</p>
        : (
          <ul className="flex flex-col divide-y rounded-lg border">
            {data.keys.map((k) => (
              <li key={k.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 text-sm">
                  <p className="font-medium">{k.name} <code className="ml-1 text-xs text-fd-muted-foreground">{k.key_prefix}…</code></p>
                  <p className="text-xs text-fd-muted-foreground">
                    {k.today} requests today{k.per_day ? ` of ${k.per_day}` : ""} · {k.last_30_days} in 30 days · up to {k.per_minute} a minute · last used {fmt(k.last_used_at)}
                  </p>
                  <p className="text-xs text-fd-muted-foreground">
                    Address search: {k.tomtom_today} today of {k.tomtom_per_day}, up to {k.tomtom_per_minute} a minute
                  </p>
                </div>
                <button onClick={() => revoke(k)} disabled={busy} className={quiet}>Revoke</button>
              </li>
            ))}
          </ul>
        )}
      {data && <p className="text-xs text-fd-muted-foreground">
        Your account can have {data.maxKeys} active key{data.maxKeys === 1 ? "" : "s"}. Need more, or higher limits? Ask the API owner.
      </p>}
    </div>
  );
}

// Set up the MCP server (/docs/mcp) in an AI client with the key just created, while it's still on screen.
function ConnectAi({ apiKey }) {
  const s = mcpSetup(window.location.origin, apiKey);
  return (
    <div className="mt-4 flex flex-col gap-3 border-t pt-4">
      <div>
        <p className="text-sm font-medium">Use it from an AI assistant</p>
        <p className="text-xs text-fd-muted-foreground">These set up the <a href="/docs/mcp" className="underline">MCP server</a> with this key. Each tool call the assistant makes counts against the key's limits.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <a href={s.cursor} className={quiet}>Add to Cursor</a>
        <a href={s.vscode} className={quiet}>Add to VS Code</a>
      </div>
      <CopyRow label="Claude Code: run this in a terminal" value={s.claudeCode} />
      <CopyRow label="Claude or ChatGPT: add a custom connector with this URL" value={s.urlWithKey} hint="The key is part of this URL, so keep it private." />
      <CopyRow label="Other MCP clients: add this to their config" value={s.json} pre />
    </div>
  );
}

function CopyRow({ label, value, hint, pre }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(value); setCopied(true); } catch { /* still selectable */ }
  }
  return (
    <div>
      <p className="mb-1 text-xs font-medium">{label}</p>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
        {pre
          ? <pre className="max-h-56 flex-1 select-all overflow-auto rounded-md border bg-fd-background px-3 py-2 text-xs">{value}</pre>
          : <code className="flex-1 select-all break-all rounded-md border bg-fd-background px-3 py-2 text-xs">{value}</code>}
        <button onClick={copy} className={quiet}>{copied ? "Copied" : "Copy"}</button>
      </div>
      {hint && <p className="mt-1 text-xs text-fd-muted-foreground">{hint}</p>}
    </div>
  );
}
