import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  ...(process.env.CONVERGE_LOCAL_BUILD === "1" ? { distDir: ".next-local" } : {}),
  devIndicators: false,
  // JSON AI requests may wait for the local model without streaming headers.
  // Keep the proxy above the backend's bounded maximum of 180 seconds.
  experimental: { proxyTimeout: 190_000 },
  ...(process.env.CONVERGE_E2E_DIST_DIR === ".next-product" ? { distDir: ".next-product" } : {}),
  ...([".next-llm", ".next-llm-build", ".next-cluster15", ".next-cluster15-build", ".next-ai", ".next-ai-build", ".next-arsm3", ".next-arsm3-build", ".next-e2e", ".next-arsm", ".next-semantic", ".next-pagination-closure", ".next-cluster02", ".next-cluster02-build", ".next-cluster04", ".next-cluster06", ".next-cluster06-build", ".next-ruler", ".next-ruler-build", ".next-cluster03-build", ".next-cluster07", ".next-cluster07-build", ".next-cluster09", ".next-cluster14", ".next-cluster14-build", ".next-cluster09-build", ".next-cluster10-build", ".next-cluster13", ".next-cluster13-build", ".next-cluster16", ".next-cluster16-build"].includes(process.env.CONVERGE_E2E_DIST_DIR ?? "") ? { distDir: process.env.CONVERGE_E2E_DIST_DIR } : {}),
  transpilePackages: ["@converge/shared", "@converge/collaboration"],
  ...([".next-learning-preview", ".next-quality", ".next-quality-build", ".next-cluster20", ".next-usability", ".next-g3-table-order", ".next-g3-order-build"].includes(process.env.CONVERGE_E2E_DIST_DIR ?? "") ? { distDir: process.env.CONVERGE_E2E_DIST_DIR } : {}),
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${process.env.API_INTERNAL_URL || "http://127.0.0.1:3388"}/api/:path*` }];
  },
  poweredByHeader: false,
};

export default nextConfig;
