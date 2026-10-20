// Timetable times are UK local time; these helpers convert between that and real instants.
// Service dates here are YYYYMMDD (GTFS style), unlike lib/engine which uses YYYY-MM-DD.
import { TZ } from "../engine/config.js";

const partsFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const parts = (instant) => Object.fromEntries(partsFormatter.formatToParts(instant).map((x) => [x.type, x.value]));

// { date: YYYYMMDD, seconds since local midnight }
export function toLocalParts(instant) {
  const p = parts(instant);
  return { date: `${p.year}${p.month}${p.day}`, seconds: Number(p.hour) * 3600 + Number(p.minute) * 60 + Number(p.second) };
}

// UTC offset of Europe/London at the given instant, in milliseconds.
function offsetAt(instant) {
  const p = parts(instant);
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

// A service date + seconds since local midnight (may exceed 24h) as a real instant.
export function localToInstant(date, seconds) {
  const naive = Date.UTC(Number(date.slice(0, 4)), Number(date.slice(4, 6)) - 1, Number(date.slice(6, 8))) + seconds * 1000;
  // Two passes handle instants near a clock change.
  let guess = naive - offsetAt(new Date(naive));
  guess = naive - offsetAt(new Date(guess));
  return new Date(guess);
}

// YYYYMMDD of the day `days` before/after.
export function shiftDate(date, days) {
  const t = Date.UTC(Number(date.slice(0, 4)), Number(date.slice(4, 6)) - 1, Number(date.slice(6, 8)) + days);
  return new Date(t).toISOString().slice(0, 10).replaceAll("-", "");
}

// 0 = Monday ... 6 = Sunday
export function weekday(date) {
  const t = Date.UTC(Number(date.slice(0, 4)), Number(date.slice(4, 6)) - 1, Number(date.slice(6, 8)));
  return (new Date(t).getUTCDay() + 6) % 7;
}

// ISO 8601 with the Europe/London offset, e.g. 2026-10-17T18:20:00+01:00
export function formatLocalIso(instant) {
  const p = parts(instant);
  const offsetMin = Math.round(offsetAt(instant) / 60000), abs = Math.abs(offsetMin);
  const off = `${offsetMin >= 0 ? "+" : "-"}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}${off}`;
}

export const formatDate = (date) => `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`;
