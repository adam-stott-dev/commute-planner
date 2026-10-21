// Signs out this browser only. supabase-js signs out every device by default (scope "global"), which would make
// someone re-enter their email on their phone because they signed out on a laptop.
import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server.js";

export async function POST(request) {
  const supabase = await supabaseServer();
  await supabase.auth.signOut({ scope: "local" });
  return NextResponse.redirect(new URL("/login", request.url), { status: 303 });
}
