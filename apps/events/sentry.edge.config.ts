import * as Sentry from "@sentry/nextjs";
import { sentryOptions } from "./sentry.shared";

const dsn = process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN;
if (dsn) Sentry.init(sentryOptions(dsn, process.env.VERCEL_ENV));
