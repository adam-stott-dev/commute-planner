import { redirect } from "next/navigation";
import { currentUser } from "@/lib/supabase/server.js";
import { HAS_DB } from "@/lib/supabase/env.js";
import App from "./components/App.jsx";

export const dynamic = "force-dynamic";

export default async function Home() {
  if (!HAS_DB) return <App local />;
  const { user } = await currentUser();
  if (!user) redirect("/login");
  return <App />;
}
