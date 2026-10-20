// Loads data/metrolink.json once per server instance. The file is built by scripts/build-metrolink.mjs before
// `next build` and shipped with the /api/v1 functions through outputFileTracingIncludes in next.config.mjs.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Timetable } from "./timetable.js";

export const DATA_FILE = path.join(process.cwd(), "data", "metrolink.json");

let cached;
export function getTimetable() {
  cached ??= readFile(DATA_FILE, "utf8")
    .then((raw) => new Timetable(JSON.parse(raw)))
    .catch((err) => {
      cached = undefined;
      if (err.code === "ENOENT") err.message = "data/metrolink.json is missing: run `npm run data` first";
      throw err;
    });
  return cached;
}
