// What every /api/v1 entry point shares (the events routes in handle.ts and
// the venue routes in venue-handle.ts): refusals, reading a body with a size
// limit, JSON checks and the reply itself. Framework-free, server only.

import { REQUEST_ID_HEADER, type ApiError, type ErrorCode } from "../contract.ts";

/** An error's code (a Postgres or driver code such as 57P01), or "" when it has none. */
export const codeOf = (e: unknown) => {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : "";
};

export type Failure = { code: ErrorCode; message?: string; fields?: ApiError["fields"]; rev?: number; retryAfter?: number };

export class Refused extends Error {
  readonly failure: Failure;
  constructor(failure: Failure) {
    super(failure.code);
    this.failure = failure;
  }
}

export function refuse(failure: Failure): never {
  throw new Refused(failure);
}

/** Reads the body as text, stopping as soon as it passes `limit` bytes, so a huge body is never held in memory. */
export async function readLimited(request: Request, limit: number): Promise<string> {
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
export const isJson = (header: string | null) => header !== null && header.split(";")[0].trim().toLowerCase() === "application/json";

export const issues = (error: { issues: { path: PropertyKey[]; message: string }[] }, prefix = "") =>
  error.issues.map((i) => ({ path: [prefix, ...i.path.map(String)].filter(Boolean).join("."), message: i.message }));

export const reply = (status: number, body: unknown, requestId: string, cacheControl = "no-store", retryAfter?: number) =>
  new Response(JSON.stringify(body), {
    status,
    // No CORS headers: a page on another origin cannot call the API. No cookies are read or set.
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": cacheControl,
      [REQUEST_ID_HEADER]: requestId,
      ...(retryAfter === undefined ? {} : { "retry-after": String(retryAfter) }),
    },
  });
