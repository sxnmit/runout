import * as Sentry from "@sentry/nextjs";
import { sentryBase } from "./sentry.shared";

Sentry.init({ ...sentryBase });
