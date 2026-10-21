"use client";
// The "Connect an AI assistant" buttons on /docs/mcp. No key needed: the assistant asks the person to sign in with
// their email (OAuth) the first time it connects.
import { useEffect, useState } from "react";
import { mcpSetup } from "@/lib/mcp/links.js";

const button = "rounded-lg bg-fd-primary px-4 py-2 text-sm font-medium text-fd-primary-foreground no-underline";
const quiet = "rounded-lg border px-3 py-1.5 text-sm hover:bg-fd-accent";

export function ConnectAi() {
  const [s, setS] = useState(null);
  useEffect(() => setS(mcpSetup(window.location.origin)), []);
  if (!s) return <Box><p className="text-sm text-fd-muted-foreground">Loading…</p></Box>;
  return (
    <Box>
      <div className="flex flex-col gap-1">
        <p className="text-sm font-medium">One click</p>
        <div className="flex flex-wrap gap-2">
          <a href={s.cursor} className={button}>Add to Cursor</a>
          <a href={s.vscode} className={button}>Add to VS Code</a>
        </div>
        <p className="text-xs text-fd-muted-foreground">Your editor opens, adds Commuter and asks you to sign in.</p>
      </div>
      <Copy label="Claude or ChatGPT: add a custom connector with this address" value={s.url}
        hint="Claude: Settings → Connectors → Add custom connector. ChatGPT: add it as a custom connector in Settings (you may need to turn on developer mode). Then sign in when asked." />
      <Copy label="Claude Code: run this, then type /mcp to sign in" value={s.claudeCode} />
      <Copy label="Other MCP clients: add this to their config" value={s.json} pre />
    </Box>
  );
}

function Box({ children }) {
  return <div className="not-prose my-6 flex flex-col gap-4 rounded-xl border bg-fd-card p-5 text-fd-card-foreground">{children}</div>;
}

function Copy({ label, value, hint, pre }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(value); setCopied(true); } catch { /* still selectable */ }
  }
  return (
    <div>
      <p className="mb-1 text-sm font-medium">{label}</p>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
        {pre
          ? <pre className="flex-1 select-all overflow-auto rounded-md border bg-fd-background px-3 py-2 text-xs">{value}</pre>
          : <code className="flex-1 select-all break-all rounded-md border bg-fd-background px-3 py-2 text-xs">{value}</code>}
        <button onClick={copy} className={quiet}>{copied ? "Copied" : "Copy"}</button>
      </div>
      {hint && <p className="mt-1 text-xs text-fd-muted-foreground">{hint}</p>}
    </div>
  );
}
