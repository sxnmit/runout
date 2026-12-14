import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Vercel sets VERCEL_ENV (production, preview or development) while building. Inlined so
  // the browser code can tell the live site from a preview. Unset anywhere but Vercel.
  env: { DEPLOY_ENV: process.env.VERCEL_ENV ?? "" },
  async headers() {
    return [
      { source: "/(.*)", headers: securityHeaders },
      // The service worker must never be served stale, or fixes cannot reach installed phones.
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }] },
    ];
  },
};

export default nextConfig;
