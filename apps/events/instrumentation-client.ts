import * as Sentry from "@sentry/nextjs";
import { sentryOptions } from "./sentry.shared";

// Session Replay is left out on purpose: it records the page address as is,
// and the director link carries its key in the address.
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
if (dsn) Sentry.init(sentryOptions(dsn, process.env.NEXT_PUBLIC_VERCEL_ENV));

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
