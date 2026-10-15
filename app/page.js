import { redirect } from "next/navigation";
import { currentUser } from "@/lib/supabase/server.js";
import App from "./components/App.jsx";

export const dynamic = "force-dynamic";

export default async function Home() {
  const { user } = await currentUser();
  if (!user) redirect("/login");
  return <App />;
}
