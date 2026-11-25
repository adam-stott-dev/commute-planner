import { redirect } from "next/navigation";
import { currentUser } from "@/lib/supabase/server.js";
import { HAS_DB, LOCAL_MODE } from "@/lib/supabase/env.js";
import Insights from "../components/Insights.jsx";

export const dynamic = "force-dynamic";
export const metadata = { title: "Charts · Commute Planner" };

export default async function Charts() {
  if (LOCAL_MODE) return <Insights local />;
  if (!HAS_DB) redirect("/");
  const { user } = await currentUser();
  if (!user) redirect("/login");
  return <Insights />;
}
