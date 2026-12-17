import test from "node:test";
import assert from "node:assert/strict";
import type { ErrorEvent } from "@sentry/nextjs";
import { sentryOptions } from "../sentry.shared.ts";

const options = sentryOptions("https://public@example.ingest.sentry.io/1", "preview");

test("the director key never leaves the device in an error report", () => {
  const event: ErrorEvent = {
    type: undefined,
    request: { url: "https://runout.example.com/t/e1#k=secret" },
    exception: {
      values: [
        {
          value: "Failed to load https://runout.example.com/t/e1#k=secret",
          stacktrace: { frames: [{ filename: "https://runout.example.com/t/e1#k=secret" }] },
        },
      ],
    },
    breadcrumbs: [{ data: { url: "/t/e1#k=secret", from: "/", to: "/t/e1#k=secret" } }],
  };
  const sent = JSON.stringify(options.beforeSend(event));
  assert.doesNotMatch(sent, /secret/);
});

test("the director key never leaves the device in a log", () => {
  const log = options.beforeSendLog({ level: "info", message: "Opened /t/e1#k=secret" });
  assert.equal(log.message, "Opened /t/e1#k=[cut]");
});

test("a player's private sign-up code never leaves the device either", () => {
  const code = "0123456789abcdef0123456789abcdef";
  const event: ErrorEvent = {
    type: undefined,
    request: { url: `https://runout.example.com/join/e1#c=${code}` },
    exception: { values: [{ value: `Failed to load https://runout.example.com/join/e1#c=${code}` }] },
    breadcrumbs: [{ data: { url: `/join/e1#c=${code}` } }],
  };
  assert.doesNotMatch(JSON.stringify(options.beforeSend(event)), new RegExp(code));
  assert.equal(options.beforeSendLog({ level: "info", message: `Opened /join/e1#c=${code}` }).message, "Opened /join/e1#c=[cut]");
});

test("the environment falls back to NODE_ENV off Vercel", () => {
  assert.equal(options.environment, "preview");
  assert.equal(sentryOptions("https://public@example.ingest.sentry.io/1", undefined).environment, process.env.NODE_ENV);
});
