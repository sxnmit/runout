// Who is calling a venue route (logic migration slice 5, ADR 0006): the
// caller's Supabase sign-in token, verified on the server before anything
// else. A token passes only when its signature checks out against this
// project's keys, it has not expired, and it was issued by this project's
// sign-in (`iss`) for signed-in users (`aud` and `role` "authenticated"). Its
// `sub` is the user's id. The token itself is never logged, stored or sent
// anywhere.
//
// Keys: the project's published key set (JWKS, for the asymmetric keys
// Supabase signs with now: ES256 or RS256), fetched from the project's URL and
// cached, and, only when it is set, the project's legacy JWT secret (HS256).
// Both come from server-only environment variables; without the project's
// URL the venue routes answer use-legacy, like the other routes without
// their database login.

import { createRemoteJWKSet, errors, jwtVerify, type JWTHeaderParameters, type JWTVerifyGetKey } from "jose";

/** The Supabase project's URL, like https://<ref>.supabase.co. Server-only: never NEXT_PUBLIC_. */
export const SUPABASE_URL_VARIABLE = "RUNOUT_SUPABASE_URL";
/** Optional: the project's legacy JWT secret, for projects that still sign with HS256. Server-only, secret. */
export const JWT_SECRET_VARIABLE = "RUNOUT_SUPABASE_JWT_SECRET";

/** The audience and role Supabase gives a signed-in user's token. An anon key's token has neither. */
export const SIGNED_IN = "authenticated";
/** The shortest legacy secret accepted (Supabase's are longer). */
export const MIN_JWT_SECRET_LENGTH = 32;
/** The longest Authorization header read. Supabase's tokens are about 1 KB. */
export const MAX_TOKEN_LENGTH = 8_192;
/** Clock difference allowed between this server and Supabase's sign-in, in seconds, for `exp` and `nbf`. */
export const CLOCK_TOLERANCE_S = 5;
/** The asymmetric algorithms Supabase signs with. `none` and anything else are refused. */
export const ASYMMETRIC = ["ES256", "RS256"] as const;

/** How the server checks a staff token: the issuer it must name, and the keys. */
export type StaffAuthConfig = {
  /** `${project URL}/auth/v1`. */
  issuer: string;
  /** The project's key set (asymmetric keys), or null to accept HS256 only. */
  jwks: JWTVerifyGetKey | null;
  /** The legacy JWT secret (HS256), or null to accept asymmetric keys only. */
  secret: Uint8Array | null;
};

/** A verified caller: the user's id (`sub`). */
export type StaffCaller = { userId: string };

/** The key set could not be reached (a network failure, a timeout, a bad answer): 503 unavailable, never a refusal or a pass. */
export class AuthUnavailable extends Error {
  readonly code: string;
  constructor(code: string) {
    super(`The sign-in keys could not be fetched (${code}).`);
    this.name = "AuthUnavailable";
    this.code = code;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Three base64url parts, none empty (an unsigned token, alg none, has an empty signature).
const COMPACT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const BEARER = /^bearer /i;

/** The token from an Authorization header (`Bearer <token>`, any case), or null when there is no usable one. Nothing is decoded here. */
export function bearerToken(header: string | null): string | null {
  if (typeof header !== "string" || header.length > MAX_TOKEN_LENGTH || !BEARER.test(header)) return null;
  const token = header.slice("bearer ".length);
  return COMPACT.test(token) ? token : null;
}

/** Errors from the key set that mean "no such key here", which is the token's fault, not an outage. */
const KEY_REFUSALS = [errors.JWKSNoMatchingKey, errors.JWKSMultipleMatchingKeys, errors.JOSENotSupported, errors.JWKInvalid, errors.JOSEAlgNotAllowed];

/**
 * Verifies `token` at `now` (milliseconds since 1970). Null when it does not
 * pass, for any reason: the caller learns nothing about which check failed.
 * Throws AuthUnavailable when the key set cannot be reached.
 */
export async function verifyStaffToken(config: StaffAuthConfig, token: string, now: number): Promise<StaffCaller | null> {
  const algorithms = [...(config.jwks ? ASYMMETRIC : []), ...(config.secret ? ["HS256"] : [])];
  const key: JWTVerifyGetKey = async (header: JWTHeaderParameters, jws) => {
    if (header.alg === "HS256") {
      if (!config.secret) throw new errors.JOSEAlgNotAllowed("HS256 is not accepted here");
      return config.secret;
    }
    if (!config.jwks) throw new errors.JOSEAlgNotAllowed(`${header.alg} is not accepted here`);
    try {
      return await config.jwks(header, jws);
    } catch (e) {
      if (KEY_REFUSALS.some((refusal) => e instanceof refusal)) throw e;
      throw new AuthUnavailable(e instanceof errors.JOSEError ? e.code : "JWKS_FETCH");
    }
  };
  try {
    const { payload } = await jwtVerify(token, key, {
      issuer: config.issuer,
      audience: SIGNED_IN,
      algorithms,
      requiredClaims: ["exp", "sub", "iss", "aud"],
      currentDate: new Date(now),
      clockTolerance: CLOCK_TOLERANCE_S,
    });
    if (payload.role !== SIGNED_IN) return null;
    if (typeof payload.sub !== "string" || !UUID.test(payload.sub)) return null;
    return { userId: payload.sub.toLowerCase() };
  } catch (e) {
    if (e instanceof AuthUnavailable) throw e;
    // Any other failure (signature, expiry, issuer, audience, shape) is the token's.
    return null;
  }
}

/**
 * The issuer for a project URL: https://<host>/auth/v1. Null when the URL is
 * not a bare https origin (http only for this machine, for local Supabase).
 */
export function issuerOf(projectUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(projectUrl.trim());
  } catch {
    return null;
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return null;
  if (url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) return null;
  return `${url.origin}/auth/v1`;
}

let warned = false;

/**
 * The staff token check from RUNOUT_SUPABASE_URL (and RUNOUT_SUPABASE_JWT_SECRET
 * when set), or null when the URL is missing or not a bare https origin, or
 * the secret is set but shorter than 32 characters. Null means every venue
 * route answers use-legacy: never "let everyone in". The reason is logged
 * once, as a fixed sentence, never a value. Never throws.
 */
export function staffAuthFromEnv(env: Record<string, string | undefined> = process.env): StaffAuthConfig | null {
  const url = env[SUPABASE_URL_VARIABLE];
  const issuer = url ? issuerOf(url) : null;
  const rawSecret = env[JWT_SECRET_VARIABLE]?.trim();
  const secretOk = !rawSecret || rawSecret.length >= MIN_JWT_SECRET_LENGTH;
  if (issuer && secretOk) {
    return {
      issuer,
      jwks: createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`), { timeoutDuration: 3_000, cooldownDuration: 30_000, cacheMaxAge: 600_000 }),
      secret: rawSecret ? new TextEncoder().encode(rawSecret) : null,
    };
  }
  if (!warned) {
    const problem = !url
      ? `${SUPABASE_URL_VARIABLE} is not set`
      : !issuer
        ? `${SUPABASE_URL_VARIABLE} is not a bare https project URL`
        : `${JWT_SECRET_VARIABLE} is shorter than ${MIN_JWT_SECRET_LENGTH} characters`;
    console.warn(`${problem}: the venue routes answer use-legacy and reach no database.`);
  }
  warned = true;
  return null;
}
