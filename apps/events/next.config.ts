import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // Geolocation is allowed for this site only. The browser keeps the policy of
  // the first page loaded, so an in-app link to /venues needs it on every page.
  // Only the venue finder asks, and only after a tap on "Use my location".
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Shared rules ship as TypeScript source from the workspace.
  transpilePackages: ["@runout/api", "@runout/db", "@runout/domain", "@runout/ui"],
  // QA only (preview/phone-qa): the phone web export lives in public/app. Real files there
  // are served first; every other /app path falls back to its index.html for expo-router.
  async rewrites() {
    return { beforeFiles: [], afterFiles: [], fallback: [{ source: "/app/:path*", destination: "/app/index.html" }] };
  },
  async headers() {
    return [
      { source: "/(.*)", headers: securityHeaders },
      // The service worker must never be served stale, or fixes cannot reach installed phones.
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }] },
    ];
  },
};

// Source maps upload only when SENTRY_AUTH_TOKEN, SENTRY_ORG and SENTRY_PROJECT
// are all set in the build environment. Without them the build is unchanged
// and the Sentry plugin prints nothing.
const { SENTRY_AUTH_TOKEN, SENTRY_ORG, SENTRY_PROJECT } = process.env;
const uploadSourceMaps = Boolean(SENTRY_AUTH_TOKEN && SENTRY_ORG && SENTRY_PROJECT);

export default withSentryConfig(nextConfig, {
  org: uploadSourceMaps ? SENTRY_ORG : undefined,
  project: uploadSourceMaps ? SENTRY_PROJECT : undefined,
  authToken: uploadSourceMaps ? SENTRY_AUTH_TOKEN : undefined,
  telemetry: false,
  silent: !uploadSourceMaps || !process.env.CI,
  sourcemaps: { injectDebugIds: uploadSourceMaps, upload: uploadSourceMaps },
  release: { create: uploadSourceMaps },
});
