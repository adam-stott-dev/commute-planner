// Magic-link landing: supports both Supabase link styles (token_hash template, or PKCE ?code=).
import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server.js";

export async function GET(request) {
  const url = new URL(request.url);
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") || "email";
  const code = url.searchParams.get("code");
  const supabase = await supabaseServer();
  let error = new Error("missing token");
  if (tokenHash) ({ error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash }));
  else if (code) ({ error } = await supabase.auth.exchangeCodeForSession(code));
  return NextResponse.redirect(new URL(error ? "/login?error=link" : "/", url.origin));
}
