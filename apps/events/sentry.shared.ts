import type { Breadcrumb, ErrorEvent } from "@sentry/nextjs";

// Shared Sentry settings for the browser, server and edge runtimes.
// Sentry stays off until NEXT_PUBLIC_SENTRY_DSN is set, so local runs, tests
// and any deploy without the variable send nothing anywhere.
export const sentryDsn = process.env.NEXT_PUBLIC_SENTRY_DSN || undefined;

// The director link carries its key after "#k=". Cut the fragment off every URL
// before it leaves the device, so the key never reaches Sentry.
const stripFragment = <T,>(value: T): T => (typeof value === "string" ? (value.split("#")[0] as T) : value);

function scrubBreadcrumb(crumb: Breadcrumb): Breadcrumb {
  if (!crumb.data) return crumb;
  const data = { ...crumb.data };
  for (const field of ["url", "from", "to"]) {
    if (field in data) data[field] = stripFragment(data[field]);
  }
  return { ...crumb, data };
}

function scrubEvent(event: ErrorEvent): ErrorEvent {
  if (event.request?.url) event.request.url = stripFragment(event.request.url);
  // When an error has no script URL, Sentry uses the page address as the file name.
  for (const exception of event.exception?.values ?? []) {
    exception.value = exception.value?.replace(/#k=[^\s"'&]*/g, "#k=[cut]");
    for (const frame of exception.stacktrace?.frames ?? []) {
      frame.filename = stripFragment(frame.filename);
      frame.abs_path = stripFragment(frame.abs_path);
    }
  }
  event.breadcrumbs = event.breadcrumbs?.map(scrubBreadcrumb);
  return event;
}

export const sentryBase = {
  dsn: sentryDsn,
  enabled: Boolean(sentryDsn),
  environment: process.env.NEXT_PUBLIC_VERCEL_ENV || process.env.NODE_ENV,
  // Player names and phone numbers stay out of Sentry: no user info, cookies,
  // headers, bodies, query strings or local variables.
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
    stackFrameVariables: false,
    databaseQueryData: false,
  },
  beforeBreadcrumb: scrubBreadcrumb,
  beforeSend: scrubEvent,
  tracesSampleRate: 0.1,
} satisfies Parameters<typeof import("@sentry/nextjs").init>[0];
