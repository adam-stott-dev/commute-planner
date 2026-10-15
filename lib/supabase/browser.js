"use client";
import { createBrowserClient } from "@supabase/ssr";
import { SUPABASE_URL, SUPABASE_KEY } from "./env.js";

let client;
export function supabaseBrowser() {
  client ||= createBrowserClient(SUPABASE_URL, SUPABASE_KEY);
  return client;
}
