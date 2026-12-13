import * as Sentry from "@sentry/nextjs";
import { sentryBase } from "./sentry.shared";

// Session Replay is left out on purpose: it records the page address as is,
// and the director link carries its key in the address.
Sentry.init({ ...sentryBase });

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
