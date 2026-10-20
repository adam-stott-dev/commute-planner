// Root layout for the API docs (/docs). The app's pages have their own root layout in app/(app), so moving between
// the two loads a fresh page and neither picks up the other's styles.
import { RootProvider } from "fumadocs-ui/provider/next";
import "./docs.css";
import { searchRoute } from "@/lib/docs/shared.js";

export const metadata = {
  metadataBase: new URL(process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000"),
  title: { default: "Commuter API", template: "%s | Commuter API" },
  description: "Greater Manchester journey planning and scheduled Metrolink tram times as a REST API.",
};

export default function Layout({ children }) {
  return (
    <html lang="en-GB" suppressHydrationWarning>
      <body className="flex flex-col min-h-screen">
        <RootProvider search={{ options: { api: searchRoute } }}>{children}</RootProvider>
      </body>
    </html>
  );
}
