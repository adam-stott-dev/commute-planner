// Supabase settings. Accepts both the classic key names and the newer publishable/secret key names.
export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
export const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

// Without Supabase the app runs in no-database mode: no sign-in, and each browser keeps its own home, routes and
// live checks in local storage. Only TOMTOM_API_KEY is needed. Background checks and plans need the database.
export const HAS_DB = Boolean(SUPABASE_URL && SUPABASE_KEY);

// No-database mode is for local development. A deployed build without Supabase stays locked (nobody can use the app
// or the API without a key) unless ALLOW_NO_DATABASE=1 is set on purpose.
export const LOCAL_MODE = !HAS_DB && (process.env.NODE_ENV !== "production" || process.env.ALLOW_NO_DATABASE === "1");
