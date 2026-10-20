// Docs search index (Fumadocs). Lives under /docs so it can't be confused with the public API.
import { createFromSource } from "fumadocs-core/search/server";
import { source } from "@/lib/docs/source.js";

export const { GET } = createFromSource(source);
