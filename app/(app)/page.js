import { redirect } from "next/navigation";
import { currentUser } from "@/lib/supabase/server.js";
import { HAS_DB, LOCAL_MODE } from "@/lib/supabase/env.js";
import App from "./components/App.jsx";

export const dynamic = "force-dynamic";

export default async function Home() {
  if (LOCAL_MODE) return <App local />;
  if (!HAS_DB) return <NotSetUp />;
  const { user } = await currentUser();
  if (!user) redirect("/login");
  return <App />;
}

// A deployed build without Supabase: there's no way to sign in, so the app stays closed.
function NotSetUp() {
  return (
    <>
      <header className="topbar"><span className="wordmark"><i aria-hidden="true" />Commute Planner</span></header>
      <div className="auth">
        <h1>Not open yet</h1>
        <p className="sub">Sign-in isn't set up on this server yet, so the planner can't be used. Check back soon.</p>
      </div>
    </>
  );
}
