// A destination's nickname ("Work", "Gym"): trimmed, single spaces, at most 40 characters; blank means none.
// Shared by the server (lib/server/core.js) and the app's pages.
export const NICKNAME_MAX = 40;
export const cleanNickname = (n) => String(n ?? "").replace(/\s+/g, " ").trim().slice(0, NICKNAME_MAX).trim() || null;
