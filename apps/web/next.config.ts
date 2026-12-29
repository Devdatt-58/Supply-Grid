import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

const nextConfig: NextConfig = {
  async headers() {
    return [{ source: "/organizations/accept-invitation", headers: [
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "Cache-Control", value: "private, no-store" },
    ] }];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default function config(phase: string): NextConfig {
  if (phase !== PHASE_DEVELOPMENT_SERVER) return nextConfig;
  const origin = new URL(process.env.API_DEV_ORIGIN ?? "http://127.0.0.1:4000");
  if (origin.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname) ||
      origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) {
    throw new Error("API_DEV_ORIGIN must be an HTTP loopback origin.");
  }
  return {
    ...nextConfig,
    allowedDevOrigins: ["127.0.0.1", "[::1]"],
    async rewrites() {
      return [{ source: "/api/v1/:path*", destination: `${origin.origin}/api/v1/:path*` },
        { source: "/api/realtime/:path*", destination: `${origin.origin}/api/realtime/:path*` }];
    },
  };
}
