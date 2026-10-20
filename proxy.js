// Keeps the Supabase session cookie fresh and sends signed-out visitors to /login.
// Without Supabase (no-database mode) it only turns the sign-in pages off.
import { NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { SUPABASE_URL, SUPABASE_KEY, HAS_DB } from "./lib/supabase/env.js";

export async function proxy(request) {
  if (!HAS_DB) {
    // No-database mode has no sign-in: send the sign-in pages to the app itself.
    const path = request.nextUrl.pathname;
    if (path === "/login" || path.startsWith("/auth/")) return NextResponse.redirect(new URL("/", request.url));
    return NextResponse.next();
  }
  let response = NextResponse.next({ request });
  const supabase = createServerClient(SUPABASE_URL, SUPABASE_KEY, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(list) {
        list.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        list.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });
  const { data } = await supabase.auth.getUser();
  if (!data?.user && request.nextUrl.pathname === "/") {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }
  return response;
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|api/cron|api/v1).*)"] };
