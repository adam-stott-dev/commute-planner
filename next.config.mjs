import { createMDX } from "fumadocs-mdx/next";

const withMDX = createMDX();

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The Metrolink API (and the MCP server, which runs its handlers) reads data/metrolink.json from disk at runtime
  // (built by `npm run data` before each build).
  outputFileTracingIncludes: { "/api/v1/**": ["./data/metrolink.json"], "/api/mcp": ["./data/metrolink.json"] },
  // The AI assistant approve page must never load inside another site's frame, or a hidden "Allow" click could
  // connect someone's account to an app they didn't choose.
  async headers() {
    return [{ source: "/oauth/:path*", headers: [{ key: "X-Frame-Options", value: "DENY" }, { key: "Content-Security-Policy", value: "frame-ancestors 'none'" }] }];
  },
};
export default withMDX(nextConfig);
