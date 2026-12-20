"use client";
import * as store from "@/lib/local-store.js";

// Top bar shared by the dashboard and the charts page. `page` marks where you are, so the other one is linked.
export default function Header({ email, onSettings, page }) {
  return (
    <header className="topbar">
      <a className="wordmark" href="/"><i aria-hidden="true" />Commute Planner</a>
      {(onSettings || page) && (
        <nav>
          {page === "charts" ? <a className="btn ghost sm" href="/">Your commute</a> : page && <a className="btn ghost sm" href="/charts">Charts</a>}
          {onSettings && <button className="ghost sm" onClick={onSettings}>Settings</button>}
          <a className="btn ghost sm" href="/docs/mcp" title="Connect Claude, ChatGPT or another AI assistant">Use with AI</a>
          {email && <form action="/auth/signout" method="post" onSubmit={store.forgetRefresh}><button className="ghost sm" title={email}>Sign out</button></form>}
        </nav>
      )}
    </header>
  );
}
