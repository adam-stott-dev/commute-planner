import { DocsBody, DocsDescription, DocsPage, DocsTitle, MarkdownCopyButton, ViewOptionsPopover } from "fumadocs-ui/layouts/docs/page";
import { notFound } from "next/navigation";
import { createRelativeLink } from "fumadocs-ui/mdx";
import { source } from "@/lib/docs/source.js";
import { getMDXComponents } from "@/lib/docs/mdx.jsx";
import { OpenAPIPage } from "@/lib/docs/api-page.jsx";
import { openapi } from "@/lib/docs/openapi.js";
import { getPageImageUrl, getPageMarkdownUrl, gitConfig } from "@/lib/docs/shared.js";
import { ApiKeys } from "@/lib/docs/api-keys.jsx";
import { ConnectAi } from "@/lib/docs/mcp-connect.jsx";
import { keyStoreConfig } from "@/lib/server/api-keys.js";
import { HAS_DB } from "@/lib/supabase/env.js";

export default async function Page(props) {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) notFound();

  const MDX = page.data.body;
  const markdownUrl = getPageMarkdownUrl(page).url;
  return (
    <DocsPage toc={page.data.toc} full={page.data.full}>
      <DocsTitle>{page.data.title}</DocsTitle>
      <DocsDescription className="mb-0">{page.data.description}</DocsDescription>
      <div className="flex flex-row gap-2 items-center border-b pb-6">
        <MarkdownCopyButton markdownUrl={markdownUrl} />
        <ViewOptionsPopover
          markdownUrl={markdownUrl}
          githubUrl={`https://github.com/${gitConfig.user}/${gitConfig.repo}/blob/${gitConfig.branch}/content/docs/${page.path}`}
        />
      </div>
      <DocsBody>
        <MDX
          components={getMDXComponents({
            // lets pages link to each other with relative file paths
            a: createRelativeLink(source, page),
            // Needs Supabase sign-in and the key store, as set when the page is built.
            ApiKeys: () => <ApiKeys enabled={HAS_DB && !!keyStoreConfig()} />,
            ConnectAi,
            OpenAPIPage: async (p) => <OpenAPIPage {...await openapi.preloadOpenAPIPage(page)} {...p} />,
          })}
        />
      </DocsBody>
    </DocsPage>
  );
}

export async function generateStaticParams() {
  return source.generateParams();
}

export async function generateMetadata(props) {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) notFound();
  return { title: page.data.title, description: page.data.description, openGraph: { images: getPageImageUrl(page).url } };
}
