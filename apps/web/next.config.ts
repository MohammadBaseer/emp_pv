import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The Express API (apps/api, not built yet) will be proxied here once it exists:
  // async rewrites() { return [{ source: "/api/:path*", destination: `${process.env.API_URL}/api/:path*` }]; },
};

export default nextConfig;
