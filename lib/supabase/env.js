// Supabase settings. Accepts both the classic key names and the newer publishable/secret key names.
export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
export const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

// Without Supabase the app runs in no-database mode: no sign-in, and each browser keeps its own home, routes and
// live checks in local storage. Only TOMTOM_API_KEY is needed. Background checks and plans need the database.
export const HAS_DB = Boolean(SUPABASE_URL && SUPABASE_KEY);
