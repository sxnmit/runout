// Shared Sentry settings for the browser, server and edge runtimes.
// Sentry stays off until NEXT_PUBLIC_SENTRY_DSN is set, so local runs, tests
// and any deploy without the variable send nothing anywhere.
export const sentryDsn = process.env.NEXT_PUBLIC_SENTRY_DSN || undefined;

export const sentryBase = {
  dsn: sentryDsn,
  enabled: Boolean(sentryDsn),
  environment: process.env.NEXT_PUBLIC_VERCEL_ENV || process.env.NODE_ENV,
  // Player names and phone numbers stay out of Sentry: no IPs, cookies or headers.
  sendDefaultPii: false,
  tracesSampleRate: 0.1,
};
