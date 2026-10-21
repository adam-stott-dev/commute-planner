// Keeps the Supabase session cookie fresh and sends signed-out visitors to /login.
// Without Supabase (no-database mode) it only turns the sign-in pages off.
// The docs share the same sign-in (for the API keys page); docs pages can also be served as Markdown.
import { NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { isMarkdownPreferred, rewritePath } from "fumadocs-core/negotiation";
import { SUPABASE_URL, SUPABASE_KEY, HAS_DB } from "./lib/supabase/env.js";
import { docsContentRoute, docsRoute } from "./lib/docs/shared.js";

const { rewrite: rewriteDocs } = rewritePath(`${docsRoute}{/*path}`, `${docsContentRoute}{/*path}/content.md`);
const { rewrite: rewriteSuffix } = rewritePath(`${docsRoute}{/*path}.md`, `${docsContentRoute}{/*path}/content.md`);

function docs(request) {
  const path = request.nextUrl.pathname;
  const suffix = rewriteSuffix(path);
  if (suffix) return NextResponse.rewrite(new URL(suffix, request.nextUrl));
  // /docs/<page> with Accept: text/markdown (AI tools) gets the Markdown version.
  const md = isMarkdownPreferred(request) && rewriteDocs(path);
  if (md) return NextResponse.rewrite(new URL(md, request.nextUrl), { headers: { Vary: "Accept" } });
  return null;
}

export async function proxy(request) {
  const p = request.nextUrl.pathname;
  if (p.startsWith("/llms.mdx/") || p.startsWith("/og/")) return NextResponse.next();
  if (p === docsRoute || p.startsWith(`${docsRoute}/`)) {
    const md = docs(request);
    if (md) return md;
    // Only the API keys page needs the session kept fresh; the rest of the docs are the same for everyone.
    if (p !== `${docsRoute}/api-keys`) return NextResponse.next();
  }
  // A PKCE magic link lands on the page it was sent from (the app, the docs' API keys page or the approve page)
  // with ?code=.
  const code = request.nextUrl.searchParams.get("code");
  if (HAS_DB && code && request.method === "GET" && !p.startsWith("/auth/")) {
    const url = new URL("/auth/confirm", request.url);
    url.searchParams.set("code", code);
    // Keep the page's other parameters (the approve page's `r`).
    const rest = new URLSearchParams(request.nextUrl.searchParams);
    rest.delete("code");
    url.searchParams.set("next", rest.size ? `${p}?${rest}` : p);
    return NextResponse.redirect(url);
  }
  if (!HAS_DB) {
    // No sign-in without Supabase: send the sign-in pages to the app itself (which says it isn't open yet when
    // deployed without a database).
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

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|api/cron|api/v1|api/mcp|api/oauth/token|api/oauth/register|\\.well-known).*)"] };
