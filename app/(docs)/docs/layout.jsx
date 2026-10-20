import { DocsLayout } from "fumadocs-ui/layouts/docs";
import { source } from "@/lib/docs/source.js";
import { baseOptions } from "@/lib/docs/layout.shared.jsx";

export default function Layout({ children }) {
  return <DocsLayout tree={source.getPageTree()} {...baseOptions()}>{children}</DocsLayout>;
}
