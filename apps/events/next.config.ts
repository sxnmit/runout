import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Shared rules ship as TypeScript source from the workspace.
  transpilePackages: ["@runout/api", "@runout/db", "@runout/domain", "@runout/ui"],
  async headers() {
    return [
      { source: "/(.*)", headers: securityHeaders },
      // The venue finder may ask for the location, only after a tap on "Use my
      // location" and only on this page; everywhere else it stays off.
      { source: "/venues", headers: [{ key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" }] },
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
