// The phone app's one way to call the Runout server's /api/v1 routes. Every screen goes
// through here, so the base address, the time limit, the sign-in token and the reading of
// the `{ data } | { error }` reply (packages/api/src/contract.ts) live in one place.
// Pure: fetch and the token source are passed in, so tests run it without a phone.
// The app's own instance is `api`; lib/auth.ts gives it the signed-in person's token.

import type { ErrorCode } from "@runout/api/contract";

/**
 * How a call ended. Never thrown: every outcome is one of these.
 * - ok: a 2xx with `{ data }`.
 * - not ok: `code` is the server's error code (contract.ts ERROR_STATUS), or one of the
 *   app's own:
 *   - "use-legacy": this server has no such route (404, 405 or 501 with no Runout error in the
 *     body, or 503 use-legacy). A screen shows "not available yet" or uses an older path.
 *   - "offline": no answer at all. "timeout": no answer in time. Either way the call may or
 *     may not have reached the server, so a write is only sent again with the same idempotency key.
 *   - "cancelled": the caller's signal stopped it.
 *   - "bad-reply": an answer that isn't the contract's shape.
 *   - "no-server": this build has no server address (EXPO_PUBLIC_RUNOUT_API_URL).
 *   - "not-signed-in" with status 0: the call needs a sign-in and nobody is signed in; nothing was sent.
 */
export type ApiCall<T> =
  | { ok: true; data: T; status: number }
  | {
      ok: false;
      code: AppErrorCode;
      /** Words for the person using the app. The server's own when it gave some. */
      message: string;
      /** The first input the message is about, when the server named one. */
      field: string | null;
      /** The HTTP status, 0 when no answer came. */
      status: number;
      /** With rate-limited: the seconds the server asked us to wait (Retry-After). */
      retryAfter?: number;
      /** With stale and save-id-reused: the stored revision. */
      rev?: number;
      /** The server's request id, for a bug report. */
      requestId?: string;
    };

export type AppErrorCode = ErrorCode | "offline" | "timeout" | "cancelled" | "bad-reply" | "no-server";

/** Whether a call sends the signed-in person's token. */
export type AuthMode =
  /** Send it when someone is signed in (the default). */
  | "optional"
  /** Refuse to send the call without one (answers not-signed-in, status 0). */
  | "required"
  /** Never send it, even when signed in (public reads that may be cached). */
  | "none";

export type CallOptions = {
  /** Sent as JSON. Leave out for no body. */
  body?: unknown;
  auth?: AuthMode;
  /** Extra headers, such as the idempotency key of a write. */
  headers?: Record<string, string>;
  /**
   * The header the sign-in token goes in, when not Authorization: a league operator step that
   * needs a key and a sign-in keeps the key in Authorization and the token in x-runout-sign-in
   * (LEAGUE_SIGN_IN_HEADER, docs/decisions/0043-league-operator-on-phone.md D-P06).
   */
  tokenHeader?: string;
  /** Stops the call, for a screen that closes while it is pending. */
  signal?: AbortSignal;
  timeoutMs?: number;
};

export type ApiOptions = {
  /** The server's origin, such as https://runout-dev.vercel.app. Null: every call answers no-server. */
  baseUrl: string | null;
  /** The signed-in person's access token, or null. */
  getToken?: () => Promise<string | null>;
  fetch?: typeof fetch;
  timeoutMs?: number;
};

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** Venue wifi stalls more often than it fails: give up instead of hanging. */
export const DEFAULT_TIMEOUT_MS = 10_000;

export const MESSAGES = {
  offline: "Couldn't reach Runout. Check your connection and try again.",
  timeout: "Runout is taking too long to answer. Try again in a moment.",
  cancelled: "Stopped.",
  "bad-reply": "Something went wrong. Try again in a moment.",
  "no-server": "This version of the app isn't set up to reach Runout.",
  "use-legacy": "This isn't available yet.",
  "not-signed-in": "Sign in to do this.",
} as const;

const LEGACY_STATUSES = new Set([404, 405, 501]);

// http only reaches a computer on the same network (Expo's dev server); anything else must be
// https, since calls carry the sign-in token.
const LOCAL_HOST = /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/;

/** The origin of a server address, or null when it isn't one the app may send a token to. */
export function apiBase(raw: string | undefined | null): string | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  const allowed = url.protocol === "https:" || (url.protocol === "http:" && LOCAL_HOST.test(url.hostname));
  if (!allowed || url.username || url.password || url.search || url.hash) return null;
  // Only the origin: a path in the setting would put /api/v1 in the wrong place.
  if (url.pathname !== "/" && url.pathname !== "") return null;
  return url.origin;
}

/**
 * Expo inlines EXPO_PUBLIC_ variables when it bundles the app, so this must read the exact
 * name. Null until apps/mobile/.env sets it.
 */
export const apiBaseFromEnv = () => apiBase(process.env.EXPO_PUBLIC_RUNOUT_API_URL);

/**
 * The address of a route under /api/v1. `path` starts with "/" and each id in it is already
 * passed through encodeURIComponent (use `route`). A path that could leave /api/v1 is a bug,
 * so it throws.
 */
export function apiUrl(base: string, path: string): string {
  if (!path.startsWith("/") || path.startsWith("//") || /(^|\/)\.\.?(\/|$|\?)/.test(path) || /[\s#\\]/.test(path)) {
    throw new TypeError(`Not an /api/v1 path: ${path}`);
  }
  return `${base}/api/v1${path}`;
}

/** A route path with each value encoded: route`/events/${id}/signup`. */
export function route(strings: TemplateStringsArray, ...values: (string | number)[]): string {
  return strings.reduce((out, s, i) => out + s + (i < values.length ? encodeURIComponent(String(values[i])) : ""), "");
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

function retryAfterOf(response: Response): number | undefined {
  const n = Number(response.headers.get("retry-after"));
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

export function createApi(options: ApiOptions) {
  const send = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));

  async function call<T>(method: Method, path: string, opts: CallOptions = {}): Promise<ApiCall<T>> {
    const fail = (code: AppErrorCode, status: number, message: string = (MESSAGES as Record<string, string>)[code] ?? MESSAGES["bad-reply"]) =>
      ({ ok: false, code, message, field: null, status }) as const;
    const base = options.baseUrl;
    if (!base) return fail("no-server", 0);
    const url = apiUrl(base, path);
    const auth = opts.auth ?? "optional";
    let token: string | null = null;
    if (auth !== "none" && options.getToken) {
      try {
        token = await options.getToken();
      } catch {
        // A token read that fails (a broken saved session) counts as signed out.
        token = null;
      }
    }
    if (auth === "required" && !token) return fail("not-signed-in", 0);
    if (opts.signal?.aborted) return fail("cancelled", 0);

    const headers: Record<string, string> = { accept: "application/json", ...opts.headers };
    if (opts.body !== undefined) headers["content-type"] = "application/json";
    if (token) headers[opts.tokenHeader ?? "authorization"] = `Bearer ${token}`;

    // AbortSignal.timeout isn't on every phone's JavaScript engine: a timer does the same.
    const abort = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      abort.abort();
    }, opts.timeoutMs ?? options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const cancel = () => abort.abort();
    opts.signal?.addEventListener("abort", cancel);

    try {
      let response: Response;
      try {
        response = await send(url, {
          method,
          headers,
          body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
          signal: abort.signal,
          cache: "no-store",
        });
      } catch {
        return fail(timedOut ? "timeout" : opts.signal?.aborted ? "cancelled" : "offline", 0);
      }

      // Read as unknown and checked below: a proxy or a crash can answer anything.
      let reply: unknown = null;
      try {
        const text = await response.text();
        reply = text ? (JSON.parse(text) as unknown) : null;
      } catch {
        if (timedOut) return fail("timeout", 0);
        if (opts.signal?.aborted) return fail("cancelled", 0);
        reply = null;
      }

      const error = isObject(reply) && isObject(reply.error) && typeof reply.error.code === "string" ? reply.error : null;
      if (response.ok && isObject(reply) && "data" in reply) return { ok: true, data: (reply as { data: T }).data, status: response.status };
      // No such route on this server. A Runout 404 (an unknown sign-up) has its own error body.
      if ((LEGACY_STATUSES.has(response.status) && !error) || (response.status === 503 && error?.code === "use-legacy")) {
        return fail("use-legacy", response.status);
      }
      if (!error) return fail("bad-reply", response.status);
      const fields = Array.isArray(error.fields) ? (error.fields as { path?: unknown }[]) : [];
      const first = fields.find((f) => isObject(f) && typeof f.path === "string");
      return {
        ok: false,
        code: error.code as ErrorCode,
        message: typeof error.message === "string" && error.message ? error.message : MESSAGES["bad-reply"],
        field: (first?.path as string | undefined) ?? null,
        status: response.status,
        ...(response.status === 429 && retryAfterOf(response) !== undefined ? { retryAfter: retryAfterOf(response) } : {}),
        ...(Number.isInteger(error.rev) ? { rev: error.rev as number } : {}),
        ...(typeof error.requestId === "string" ? { requestId: error.requestId } : {}),
      };
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", cancel);
    }
  }

  return {
    call,
    get: <T>(path: string, opts?: Omit<CallOptions, "body">) => call<T>("GET", path, opts),
    post: <T>(path: string, body?: unknown, opts?: Omit<CallOptions, "body">) => call<T>("POST", path, { ...opts, body }),
    put: <T>(path: string, body?: unknown, opts?: Omit<CallOptions, "body">) => call<T>("PUT", path, { ...opts, body }),
    patch: <T>(path: string, body?: unknown, opts?: Omit<CallOptions, "body">) => call<T>("PATCH", path, { ...opts, body }),
    delete: <T>(path: string, body?: unknown, opts?: Omit<CallOptions, "body">) => call<T>("DELETE", path, { ...opts, body }),
  };
}

export type Api = ReturnType<typeof createApi>;

// The app's own instance. lib/auth.ts sets the token source when it loads (the root layout
// imports it), so this file needs no Supabase or secure store and tests can load it.
let tokenSource: (() => Promise<string | null>) | null = null;

/** Called once by lib/auth.ts. */
export function setTokenSource(source: (() => Promise<string | null>) | null) {
  tokenSource = source;
}

/** The app's calls to the Runout server: `await api.get<SignupSummary>(route\`/events/${id}/signup\`, { auth: "none" })`. */
export const api: Api = createApi({
  baseUrl: apiBaseFromEnv(),
  getToken: () => (tokenSource ? tokenSource() : Promise.resolve(null)),
});
