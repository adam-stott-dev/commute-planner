// Runs a Metrolink API handler with the timetable loaded.
import { getTimetable } from "./data.js";
import { apiError } from "../server/api.js";

export async function withTimetable(handler) {
  let tt;
  try { tt = await getTimetable(); }
  catch (err) { console.error(err); return apiError(500, "internal_error", "Something went wrong while reading the timetable."); }
  return handler(tt);
}
