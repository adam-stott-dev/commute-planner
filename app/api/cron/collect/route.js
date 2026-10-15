// Background job (Vercel Cron, every 5 minutes): live TomTom check for every active route whose
// leave window is open right now, saved as a reading. Routes sharing a home and target share one request.
import { supabaseAdmin } from "@/lib/supabase/admin.js";
import { HAS_DB } from "@/lib/supabase/env.js";
import { isDue, slotFor, liveJourneys, readingRow, hasHome } from "@/lib/server/core.js";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function GET(request) {
  if (process.env.CRON_SECRET && request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return Response.json({ error: "unauthorised" }, { status: 401 });
  }
  if (!HAS_DB) return Response.json({ skipped: "No database: background checks are off" });
  const key = process.env.TOMTOM_API_KEY;
  if (!key) return Response.json({ error: "TOMTOM_API_KEY is not set" }, { status: 500 });
  const db = supabaseAdmin();
  const now = new Date();
  const s = slotFor(now);

  const { data: routes, error } = await db.from("routes").select("*").eq("active", true).contains("days", [s.dow]);
  if (error) return Response.json({ error: error.message }, { status: 500 });
  const due = routes.filter((r) => isDue(r, now));
  if (!due.length) return Response.json({ slot: s.slot, due: 0 });

  // Skip routes that already have a reading for this slot (e.g. the job ran twice, or "check now").
  const { data: done } = await db.from("readings").select("route_id").eq("local_date", s.date).eq("slot", s.slot).in("route_id", due.map((r) => r.id));
  const doneIds = new Set((done || []).map((r) => r.route_id));
  const todo = due.filter((r) => !doneIds.has(r.id));
  const { data: profiles } = todo.length
    ? await db.from("profiles").select("user_id, home_lat, home_lon, mpg").in("user_id", [...new Set(todo.map((r) => r.user_id))])
    : { data: [] };
  const byUser = new Map((profiles || []).map((p) => [p.user_id, p]));
  const items = todo.filter((r) => hasHome(byUser.get(r.user_id))).map((route) => ({ route, profile: byUser.get(route.user_id) }));

  const journeys = await liveJourneys(items, now, key);
  const rows = items.map((it, i) => readingRow(it.route, now, journeys[i]));
  if (rows.length) {
    const { error: e2 } = await db.from("readings").upsert(rows, { onConflict: "route_id,local_date,slot", ignoreDuplicates: true });
    if (e2) return Response.json({ error: e2.message }, { status: 500 });
  }
  return Response.json({ slot: s.slot, due: due.length, checked: rows.length, failed: journeys.filter((j) => j.error).length });
}
