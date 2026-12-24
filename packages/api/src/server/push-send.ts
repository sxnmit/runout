// Sends push notifications through Expo's push service (PH8). Off unless
// RUNOUT_PUSH is "on" AND PUSH_TOKENS_ENABLED is "true": with push on and the
// token switch off, senderFromEnv gives the quiet sender, which sends nothing,
// so the notifier still forgets an ended event's tokens and its claims still
// run the database's small purge, but no phone is ever called. Never throws and never logs: a failed, slow or refused
// batch is counted, so a caller after a save can't be changed by it. Only the
// tickets Expo answers at once are read; the later receipts are not (a known
// gap, in the PR body). A token is never put in an error, a log or a report.

import { PUSH_CHANNEL_ID, type PushData } from "../push-contract.ts";

export const PUSH_SWITCH_VARIABLE = "RUNOUT_PUSH"; // "on" turns push on; anything else: off
/**
 * "true" lets the push-token route store phone tokens and lets pushes go out; anything else:
 * off. Off by default everywhere until Sunny answers how long a token may be kept (F-3).
 */
export const PUSH_TOKENS_VARIABLE = "PUSH_TOKENS_ENABLED";
export const EXPO_TOKEN_VARIABLE = "EXPO_ACCESS_TOKEN"; // optional; sent as Bearer when set
export const EXPO_SEND_URL = "https://exp.host/--/api/v2/push/send";

/** Expo takes at most 100 messages per request. */
export const EXPO_BATCH = 100;
/** How long one batch may take before it counts as failed. */
export const EXPO_TIMEOUT_MS = 5_000;

export type PushMessage = {
  to: string;
  title: string;
  body: string;
  data: PushData;
  channelId: typeof PUSH_CHANNEL_ID;
  sound: "default";
  priority: "high";
};

/** sent: tickets with status ok. deadTokens: tickets with details.error DeviceNotRegistered. failed: every other error ticket or a failed batch. */
export type SendResult = { sent: number; failed: number; deadTokens: string[] };

export interface PushSender {
  /** Batches of at most 100 to Expo, a 5 s time limit per batch. Never throws: a failure is counted. */
  send(messages: PushMessage[]): Promise<SendResult>;
}

type Ticket = { status?: unknown; details?: { error?: unknown } };

/** Reads one batch's answer into the result. Anything not in Expo's shape counts the whole batch as failed. */
function count(batch: PushMessage[], answer: unknown, result: SendResult) {
  const tickets = (answer as { data?: unknown } | null)?.data;
  if (!Array.isArray(tickets) || tickets.length !== batch.length) {
    result.failed += batch.length;
    return;
  }
  tickets.forEach((t: Ticket | null, i) => {
    if (t?.status === "ok") result.sent += 1;
    else if (t?.status === "error" && t.details?.error === "DeviceNotRegistered") result.deadTokens.push(batch[i].to);
    else result.failed += 1;
  });
}

async function sendBatch(batch: PushMessage[], opts: { accessToken: string | null; fetch: typeof fetch; timeoutMs: number }, result: SendResult) {
  const headers: Record<string, string> = { accept: "application/json", "content-type": "application/json" };
  if (opts.accessToken) headers.authorization = `Bearer ${opts.accessToken}`;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // A fetch that ignores the abort still ends the wait: whichever comes first decides.
  const timedOut = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve("timeout");
    }, opts.timeoutMs);
  });
  try {
    const answer = await Promise.race([
      (async () => {
        const res = await opts.fetch(EXPO_SEND_URL, { method: "POST", headers, body: JSON.stringify(batch), signal: controller.signal });
        if (!res.ok) return null;
        return (await res.json()) as unknown;
      })(),
      timedOut,
    ]);
    if (answer === "timeout" || answer === null) result.failed += batch.length;
    else count(batch, answer, result);
  } catch {
    result.failed += batch.length;
  } finally {
    clearTimeout(timer);
  }
}

export function expoSender(opts: { accessToken: string | null; fetch?: typeof fetch; timeoutMs?: number }): PushSender {
  const settings = { accessToken: opts.accessToken || null, fetch: opts.fetch ?? globalThis.fetch, timeoutMs: opts.timeoutMs ?? EXPO_TIMEOUT_MS };
  return {
    async send(messages) {
      const result: SendResult = { sent: 0, failed: 0, deadTokens: [] };
      for (let i = 0; i < messages.length; i += EXPO_BATCH) await sendBatch(messages.slice(i, i + EXPO_BATCH), settings, result);
      return result;
    },
  };
}

/** Sends nothing and calls nothing: what push uses while the token switch is off. */
export const quietSender: PushSender = {
  async send() {
    return { sent: 0, failed: 0, deadTokens: [] };
  },
};

export function pushOn(env: Record<string, string | undefined> = process.env): boolean {
  return env[PUSH_SWITCH_VARIABLE] === "on";
}

/** Whether phone tokens may be stored and pushes sent: PUSH_TOKENS_ENABLED is exactly "true". */
export function pushTokensOn(env: Record<string, string | undefined> = process.env): boolean {
  return env[PUSH_TOKENS_VARIABLE] === "true";
}

/** Null unless RUNOUT_PUSH is "on"; the quiet sender unless PUSH_TOKENS_ENABLED is "true" too. */
export function senderFromEnv(env: Record<string, string | undefined> = process.env): PushSender | null {
  if (!pushOn(env)) return null;
  if (!pushTokensOn(env)) return quietSender;
  return expoSender({ accessToken: env[EXPO_TOKEN_VARIABLE] || null });
}
