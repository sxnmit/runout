// The HTTP entry point for /api/v1: routing, the director key, body limits,
// input schemas, error mapping and the request log. Framework-free: it takes a
// web Request and answers a web Response, so Next.js mounts it in one short
// file and tests call it directly.

import { randomUUID } from "node:crypto";
import { parseDirectorKey } from "@runout/domain/access";
import { MAX_SAVE_BYTES } from "@runout/domain/save";
import { StoreUnavailable, type Store } from "@runout/db/server";
import {
  ERROR_STATUS,
  EventId,
  REQUEST_ID_HEADER,
  REV_CACHE_CONTROL,
  SAVE_ID_HEADER,
  SaveEventBody,
  SaveId,
  type ApiError,
  type ErrorCode,
  type EventRevReply,
  type LoadEventReply,
} from "../contract.ts";
import { loadEvent } from "./load-event.ts";
import { hashBody, saveEvent } from "./save-event.ts";

/** One line per request. Never a key, a name, a phone or a body. */
export type RequestLog = { method: string; route: string; status: number; ms: number; requestId: string; eventId: string | null };

/**
 * What a failed request reports for the error monitor: a fixed kind and the
 * error's code (a Postgres or driver code such as 57P01, or "" for a bug),
 * never its message, which may quote stored data, and never its class name,
 * which minifying turns into a single letter.
 */
export type ErrorReport = { requestId: string; route: string; kind: "unavailable" | "internal"; code: string };

export type Deps = {
  /** Null when the server has no database here (RUNOUT_DATABASE_URL unset): every route answers use-legacy. */
  store: Store | null;
  log?: (line: RequestLog) => void;
  report?: (error: ErrorReport) => void;
  requestId?: () => string;
};

type RouteName = "PUT /api/v1/events/:id" | "GET /api/v1/events/:id" | "GET /api/v1/events/:id/rev";

/** The routes, by method and the path after the event id. */
const ROUTES: { method: string; rest: string; name: RouteName }[] = [
  { method: "PUT", rest: "", name: "PUT /api/v1/events/:id" },
  { method: "GET", rest: "", name: "GET /api/v1/events/:id" },
  { method: "GET", rest: "/rev", name: "GET /api/v1/events/:id/rev" },
];
const EVENT_PATH = /^\/api\/v1\/events\/([^/]+)(\/rev)?$/;

const MESSAGES: Partial<Record<ErrorCode, string>> = {
  "no-key": "This needs the event's director key.",
  "not-found": "There is no such address in the Runout API.",
  "too-large": "That event is too big to save. Nothing was saved.",
  "unsupported-media-type": "A save has to be sent as JSON. Nothing was saved.",
  "use-legacy": "The server cannot save here yet. Save the old way.",
  unavailable: "Could not reach the database. Nothing was saved. Try again in a moment.",
  internal: "Something went wrong on the server. Nothing was saved.",
};

/** A load changes nothing, so its messages do not say "Nothing was saved". */
const READ_MESSAGES: Partial<Record<ErrorCode, string>> = {
  "use-legacy": "The server cannot load events here yet. Load the old way.",
  unavailable: "Could not reach the database. Try again in a moment.",
  internal: "Something went wrong on the server.",
};

type Failure = { code: ErrorCode; message?: string; fields?: ApiError["fields"]; rev?: number };

class Refused extends Error {
  readonly failure: Failure;
  constructor(failure: Failure) {
    super(failure.code);
    this.failure = failure;
  }
}

function refuse(failure: Failure): never {
  throw new Refused(failure);
}

/** Reads the body as text, stopping as soon as it passes `limit` bytes, so a huge body is never held in memory. */
async function readLimited(request: Request, limit: number): Promise<string> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) refuse({ code: "too-large" });
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      refuse({ code: "too-large" });
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** application/json, in any case, with or without parameters such as charset. */
const isJson = (header: string | null) => header !== null && header.split(";")[0].trim().toLowerCase() === "application/json";

const issues = (error: { issues: { path: PropertyKey[]; message: string }[] }, prefix = "") =>
  error.issues.map((i) => ({ path: [prefix, ...i.path.map(String)].filter(Boolean).join("."), message: i.message }));

/** The event id from the address, or a 400 naming it. A malformed id is never 404, so a client does not mistake it for "no route". */
function eventId(rawId: string): string {
  const id = EventId.safeParse(rawId);
  if (!id.success) refuse({ code: "invalid", message: "That is not an event id.", fields: [{ path: "id", message: "6 to 16 lower-case letters and digits" }] });
  return id.data;
}

async function save(request: Request, rawId: string, store: Store) {
  const id = eventId(rawId);
  // The key is checked before anything is read or looked up (#156).
  const key = parseDirectorKey(request.headers.get("authorization"));
  if (!key) refuse({ code: "no-key" });
  const saveIdHeader = request.headers.get(SAVE_ID_HEADER);
  const saveId = saveIdHeader === null ? null : SaveId.safeParse(saveIdHeader);
  if (saveId && !saveId.success) refuse({ code: "invalid", message: "The save id is not valid.", fields: [{ path: "Idempotency-Key", message: "8 to 100 letters, digits, - or _" }] });

  if (!isJson(request.headers.get("content-type"))) refuse({ code: "unsupported-media-type" });

  const text = await readLimited(request, MAX_SAVE_BYTES);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    refuse({ code: "invalid", message: "The request is not valid JSON. Nothing was saved.", fields: [{ path: "", message: "not JSON" }] });
  }
  const body = SaveEventBody.safeParse(json);
  if (!body.success) refuse({ code: "invalid", message: "The save is not in the expected shape. Nothing was saved.", fields: issues(body.error) });

  const outcome = await saveEvent(store, { id, key, body: body.data, saveId: saveId?.success ? saveId.data : null, bodyHash: hashBody(text) });
  if (!outcome.ok) {
    refuse({ code: outcome.code, message: outcome.message, rev: outcome.rev, fields: outcome.field ? [{ path: outcome.field, message: outcome.message }] : [] });
  }
  return { rev: outcome.rev };
}

async function load(request: Request, rawId: string, store: Store): Promise<LoadEventReply> {
  const id = eventId(rawId);
  // As for a save: no usable key ends the request before any database call.
  const key = parseDirectorKey(request.headers.get("authorization"));
  if (!key) refuse({ code: "no-key" });
  const outcome = await loadEvent(store, { id, key });
  if (!outcome.ok) refuse({ code: outcome.code, message: outcome.message });
  return outcome.reply;
}

/**
 * The revision alone, for anyone: it is the number the public key can read
 * from tournaments today, and this answer may be cached at the edge, where no
 * key could be checked. Any Authorization header is ignored.
 */
async function rev(request: Request, rawId: string, store: Store): Promise<EventRevReply> {
  // The edge caches by the full address, so a query string (even a bare "?")
  // would skip its copy and make every request a database call on the
  // server's one connection. The app never sends one; refuse it before any
  // database call. The refusal, like every refusal, is no-store.
  if (request.url.split("#")[0].includes("?")) {
    refuse({ code: "invalid", message: "The revision address takes no query string.", fields: [{ path: "query", message: "none allowed" }] });
  }
  return { rev: await store.readRev(eventId(rawId)) };
}

const reply = (status: number, body: unknown, requestId: string, cacheControl = "no-store") =>
  new Response(JSON.stringify(body), {
    status,
    // No CORS headers: a page on another origin cannot call the API. No cookies are read or set.
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": cacheControl, [REQUEST_ID_HEADER]: requestId },
  });

export async function handle(request: Request, deps: Deps): Promise<Response> {
  const started = Date.now();
  const requestId = deps.requestId?.() ?? `req_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const path = new URL(request.url).pathname.replace(/\/+$/, "");
  const match = EVENT_PATH.exec(path);
  const found = match ? ROUTES.find((r) => r.method === request.method && r.rest === (match[2] ?? "")) : undefined;
  const route = found?.name ?? `${request.method} unknown`;
  const loggedId = match && EventId.safeParse(match[1]).success ? match[1] : null;
  const messages = request.method === "GET" ? { ...MESSAGES, ...READ_MESSAGES } : MESSAGES;

  let status: number;
  let body: unknown;
  let cacheControl: string | undefined;
  try {
    if (!found || !match) refuse({ code: "not-found" });
    if (!deps.store) refuse({ code: "use-legacy" });
    const store = deps.store;
    if (found.name === "PUT /api/v1/events/:id") body = { data: await save(request, match[1], store) };
    else if (found.name === "GET /api/v1/events/:id") body = { data: await load(request, match[1], store) };
    else {
      body = { data: await rev(request, match[1], store) };
      cacheControl = REV_CACHE_CONTROL;
    }
    status = 200;
  } catch (e) {
    const failure: Failure =
      e instanceof Refused ? e.failure : e instanceof StoreUnavailable ? { code: "unavailable" } : { code: "internal" };
    if (!(e instanceof Refused)) {
      const code = (e as { code?: unknown } | null)?.code;
      deps.report?.({ requestId, route, kind: e instanceof StoreUnavailable ? "unavailable" : "internal", code: typeof code === "string" ? code : "" });
    }
    status = ERROR_STATUS[failure.code];
    const error: ApiError = {
      code: failure.code,
      message: failure.message ?? messages[failure.code] ?? "That was refused.",
      requestId,
      fields: failure.fields ?? [],
      ...(failure.rev === undefined ? {} : { rev: failure.rev }),
    };
    body = { error };
  }
  deps.log?.({ method: request.method, route, status, ms: Date.now() - started, requestId, eventId: loggedId });
  return reply(status, body, requestId, cacheControl);
}
