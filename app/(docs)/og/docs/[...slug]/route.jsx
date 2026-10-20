// Social preview image for each docs page.
import { notFound } from "next/navigation";
import { generateOGImage } from "fumadocs-ui/og";
import { source } from "@/lib/docs/source.js";
import { appName, getPageImageUrl } from "@/lib/docs/shared.js";

export const revalidate = false;

export async function GET(_req, { params }) {
  const { slug } = await params;
  const page = source.getPage(slug.slice(0, -1));
  if (!page) notFound();
  return generateOGImage({ title: page.data.title, description: page.data.description, site: appName });
}

export function generateStaticParams() {
  return source.getPages().map((page) => ({ lang: page.locale, slug: getPageImageUrl(page).segments }));
}
