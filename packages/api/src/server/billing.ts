// The memberships routes' port to Stripe, in TEST MODE ONLY, over Stripe's REST
// API with fetch (no Stripe package). Nothing here ever takes a live key: a key
// that isn't a secret or restricted test key gives no billing at all, and the
// routes then answer unavailable. The webhook's signature is checked with
// Stripe's own scheme (verifyStripeSignature).
//
// Never logs or returns a key. Errors carry Stripe's error code only.

import { createHmac, timingSafeEqual } from "node:crypto";

export type CheckoutInput = {
  membershipId: string;
  planId: string;
  venueId: string;
  userId: string;
  priceCents: number;
  currency: string;
  interval: "month" | "year";
  planName: string;
};

export type Billing = {
  /** A Stripe Checkout page for the first payment of a subscription. */
  createCheckout(i: CheckoutInput): Promise<{ url: string; sessionId: string }>;
  /** The subscription stops at the end of the paid period. */
  cancelAtPeriodEnd(subscriptionId: string): Promise<void>;
  /** Takes back cancelAtPeriodEnd. */
  resume(subscriptionId: string): Promise<void>;
  /** Ends the subscription now (a payment for a membership that no longer exists). */
  cancelNow(subscriptionId: string): Promise<void>;
  /** Closes an unpaid Checkout page, so a replaced or removed membership can't be paid for later. Optional: best effort. */
  expireCheckout?(sessionId: string): Promise<void>;
};

export const STRIPE_KEY_VARIABLE = "STRIPE_SECRET_KEY";
export const STRIPE_WEBHOOK_SECRET_VARIABLE = "STRIPE_WEBHOOK_SECRET";
/** Where Checkout sends the player back: the app's own address. */
export const APP_URL_VARIABLE = "RUNOUT_APP_URL";

/** A Stripe call that failed: its HTTP status and Stripe's error code, never the message (it can quote input). */
export class BillingFailed extends Error {
  readonly status: number;
  readonly stripeCode: string;
  constructor(status: number, stripeCode: string) {
    super(`stripe ${status} ${stripeCode}`);
    this.status = status;
    this.stripeCode = stripeCode;
    this.name = "BillingFailed";
  }
}

/** Only a secret or restricted TEST key. A publishable key can't charge; a live key is never used. */
export const isTestKey = (key: string | undefined): key is string => typeof key === "string" && /^(sk|rk)_test_[A-Za-z0-9_]+$/.test(key);

type Fetch = typeof fetch;

/** Stripe's form encoding, nested keys in brackets. */
function form(fields: Record<string, string | number | undefined>): string {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) if (v !== undefined) body.append(k, String(v));
  return body.toString();
}

/**
 * Billing over Stripe's API with a test key, or null when STRIPE_SECRET_KEY is
 * missing or is not a test key (a live key is reported once, never printed).
 */
export function billingFromEnv(
  env: Record<string, string | undefined> = process.env,
  opts: { fetch?: Fetch; warn?: (message: string) => void; now?: () => number } = {},
): Billing | null {
  const key = env[STRIPE_KEY_VARIABLE];
  if (!key) return null;
  if (!isTestKey(key)) {
    if (/^(sk|rk)_live_/.test(key)) (opts.warn ?? console.warn)(`${STRIPE_KEY_VARIABLE} is a live key: memberships billing is off (test mode only).`);
    return null;
  }
  const doFetch = opts.fetch ?? fetch;
  const now = opts.now ?? Date.now;
  const appUrl = (env[APP_URL_VARIABLE] ?? "http://localhost:3000").replace(/\/+$/, "");
  const call = async (method: "POST" | "DELETE", path: string, body?: string): Promise<Record<string, unknown>> => {
    const res = await doFetch(`https://api.stripe.com/v1/${path}`, {
      method,
      headers: { authorization: `Bearer ${key}`, "content-type": "application/x-www-form-urlencoded", "stripe-version": "2024-06-20" },
      body,
    });
    const json = (await res.json().catch(() => ({}))) as { error?: { code?: string; type?: string }; livemode?: boolean } & Record<string, unknown>;
    if (!res.ok) throw new BillingFailed(res.status, json.error?.code ?? json.error?.type ?? "unknown");
    // A test key only ever reaches test mode; refuse anything that says otherwise.
    if (json.livemode === true) throw new BillingFailed(500, "livemode");
    return json;
  };
  return {
    async createCheckout(i) {
      const s = await call(
        "POST",
        "checkout/sessions",
        form({
          mode: "subscription",
          client_reference_id: i.membershipId,
          "metadata[membershipId]": i.membershipId,
          "subscription_data[metadata][membershipId]": i.membershipId,
          "line_items[0][quantity]": 1,
          "line_items[0][price_data][currency]": i.currency.toLowerCase(),
          "line_items[0][price_data][unit_amount]": i.priceCents,
          "line_items[0][price_data][recurring][interval]": i.interval,
          "line_items[0][price_data][product_data][name]": i.planName,
          // A free plan needs no card.
          payment_method_collection: "if_required",
          // Stripe's shortest: an abandoned page stops taking money after 30 minutes.
          expires_at: Math.floor(now() / 1000) + 31 * 60,
          success_url: `${appUrl}/memberships?checkout=done`,
          cancel_url: `${appUrl}/memberships?checkout=cancelled`,
        }),
      );
      if (typeof s.url !== "string" || typeof s.id !== "string") throw new BillingFailed(502, "no-url");
      return { url: s.url, sessionId: s.id };
    },
    async cancelAtPeriodEnd(subscriptionId) {
      await call("POST", `subscriptions/${encodeURIComponent(subscriptionId)}`, form({ cancel_at_period_end: "true" }));
    },
    async resume(subscriptionId) {
      await call("POST", `subscriptions/${encodeURIComponent(subscriptionId)}`, form({ cancel_at_period_end: "false" }));
    },
    async cancelNow(subscriptionId) {
      await call("DELETE", `subscriptions/${encodeURIComponent(subscriptionId)}`);
    },
    async expireCheckout(sessionId) {
      await call("POST", `checkout/sessions/${encodeURIComponent(sessionId)}/expire`);
    },
  };
}

/**
 * Whether `header` (Stripe-Signature) signs `payload` with `secret`, made
 * within `toleranceSec` of `nowMs`: "t=<unix seconds>,v1=<hex HMAC-SHA256 of
 * `${t}.${payload}`>", with any number of v1 values. Constant-time compare.
 */
export function verifyStripeSignature(payload: string, header: string, secret: string, nowMs: number, toleranceSec = 300): boolean {
  if (typeof header !== "string" || header.length === 0 || header.length > 2_048 || !secret) return false;
  let t: number | null = null;
  const v1: string[] = [];
  for (const part of header.split(",")) {
    const eq = part.indexOf("=");
    if (eq < 1) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k === "t" && /^\d{1,12}$/.test(v)) t = Number(v);
    else if (k === "v1" && /^[0-9a-f]{64}$/i.test(v)) v1.push(v.toLowerCase());
  }
  if (t === null || v1.length === 0) return false;
  if (Math.abs(nowMs / 1000 - t) > toleranceSec) return false;
  const expected = createHmac("sha256", secret).update(`${t}.${payload}`).digest();
  return v1.some((hex) => {
    const got = Buffer.from(hex, "hex");
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
}
