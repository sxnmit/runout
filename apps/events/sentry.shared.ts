import type { Breadcrumb, ErrorEvent, Log } from "@sentry/nextjs";

// Shared Sentry settings for the browser, server and edge runtimes.
// Each runtime calls Sentry.init only when it has a DSN, so local runs, tests
// and any deploy without one send nothing anywhere.

// The director link carries its key after "#k=", and a player's private
// sign-up link its code after "#c=". Cut the fragment off every URL before it
// leaves the device, so neither reaches Sentry.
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
    if (exception.value) exception.value = cutKey(exception.value);
    for (const frame of exception.stacktrace?.frames ?? []) {
      frame.filename = stripFragment(frame.filename);
      frame.abs_path = stripFragment(frame.abs_path);
    }
  }
  event.breadcrumbs = event.breadcrumbs?.map(scrubBreadcrumb);
  return event;
}

const cutKey = (text: string) => text.replace(/#([kc])=[^\s"'&]*/g, "#$1=[cut]");

function scrubLog(log: Log): Log {
  return { ...log, message: cutKey(log.message) };
}

// vercelEnv is VERCEL_ENV on the server and NEXT_PUBLIC_VERCEL_ENV in the
// browser, which only sees NEXT_PUBLIC_ variables.
export function sentryOptions(dsn: string, vercelEnv: string | undefined) {
  return {
    dsn,
    environment: vercelEnv || process.env.NODE_ENV,
    // Player names and phone numbers stay out of Sentry: no user info, cookies,
    // headers, bodies, query strings or local variables. This is what
    // sendDefaultPii: false meant before SDK v11 replaced it with dataCollection.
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
    // Since SDK v11, Sentry.logger.* sends logs whenever Sentry is on; there is
    // no enableLogs switch any more.
    beforeSendLog: scrubLog,
    tracesSampleRate: 0.1,
  } satisfies Parameters<typeof import("@sentry/nextjs").init>[0];
}
