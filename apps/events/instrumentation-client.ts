import * as Sentry from "@sentry/nextjs";
import { sentryBase } from "./sentry.shared";

Sentry.init({
  ...sentryBase,
  integrations: [
    // Replays only record when an error happens, with every bit of text masked
    // and images and media blocked, so no player details are captured.
    Sentry.replayIntegration({ maskAllText: true, maskAllInputs: true, blockAllMedia: true }),
  ],
  replaysSessionSampleRate: 0,
  replaysOnErrorSampleRate: 1,
});

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
