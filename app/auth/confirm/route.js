// Magic-link landing for the app, the docs' API keys page and the AI assistant approve page (one shared sign-in).
// Supports both Supabase link styles: the token_hash email template, or PKCE ?code= (the proxy sends those here).
// `next` is where to go after: a path or a URL on this site (the template passes {{ .RedirectTo }}); anything else
// goes to the app.
import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server.js";

function nextPath(value, origin) {
  try {
    const u = new URL(value || "/", origin);
    return u.origin === origin ? `${u.pathname}${u.search}` : "/";
  } catch { return "/"; }
}

export async function GET(request) {
  const url = new URL(request.url);
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") || "email";
  const code = url.searchParams.get("code");
  const next = nextPath(url.searchParams.get("next"), url.origin);
  const supabase = await supabaseServer();
  let error = new Error("missing token");
  if (tokenHash) ({ error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash }));
  else if (code) ({ error } = await supabase.auth.exchangeCodeForSession(code));
  if (error) return NextResponse.redirect(new URL(next.startsWith("/docs") || next.startsWith("/oauth/") ? `${next.split("?")[0]}?error=link` : "/login?error=link", url.origin));
  return NextResponse.redirect(new URL(next, url.origin));
}
