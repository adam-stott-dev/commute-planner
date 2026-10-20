import { createMDX } from "fumadocs-mdx/next";

const withMDX = createMDX();

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The Metrolink API reads data/metrolink.json from disk at runtime (built by `npm run data` before each build).
  outputFileTracingIncludes: { "/api/v1/**": ["./data/metrolink.json"] },
};
export default withMDX(nextConfig);
