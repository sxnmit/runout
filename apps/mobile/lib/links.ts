// The web addresses the phone app opens itself (iOS universal links, Android app links).
// Each one is a page of apps/events, so a link someone shares opens the app when it is
// installed and the same page in a browser when it isn't. app.json lists the same paths;
// tests/links.test.ts checks app.json, this list and both apps' routes agree.

/** The site whose links the app claims. The dev deployment until Runout has its own domain. */
export const LINK_HOST = "runout-dev.vercel.app";

export const LINK_PATHS = [
  /** An event's live standings: /live/<event id>. */
  { prefix: "/live/", web: "app/live/[id]/page.tsx", app: "app/live/[id].tsx" },
  /** A sign-up page, which the sign-up QR code points to: /join/<event id>. */
  { prefix: "/join/", web: "app/join/[id]/page.tsx", app: "app/join/[id].tsx" },
  /** A league team invite: /leagues/team/join#<code>. */
  { prefix: "/leagues/team/join", web: "app/leagues/team/join/page.tsx", app: "app/leagues/team/join.tsx" },
] as const;

/**
 * The in-app path for a pasted or scanned Runout address, or null when it isn't one the app
 * opens. Only https links on LINK_HOST and runout:// links count, so a look-alike site's link
 * never opens a screen.
 */
export function appPath(input: string): string | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    // Not an address at all (an event id typed by hand, or text): nothing to open.
    return null;
  }
  const path =
    url.protocol === "https:" && url.host === LINK_HOST
      ? url.pathname
      : url.protocol === "runout:"
        ? `/${url.host}${url.pathname}`.replace(/\/+$/, "")
        : null;
  if (path === null) return null;
  const opens = (prefix: string) => (prefix.endsWith("/") ? path.startsWith(prefix) && path.length > prefix.length : path === prefix);
  return LINK_PATHS.some((l) => opens(l.prefix)) ? path : null;
}

/**
 * DMS1 STUB (test-first, tests/dms1-contract.md). The event and key in a pasted director link:
 * https://LINK_HOST/t/<event id>#k=<key> (lives) or /team/<event id>#k=<key> (team), or the
 * same under runout://. Null for anything else, a key in the query string included. appPath
 * stays null for these links, so a key never becomes an in-app route.
 */
export function directorLink(input: string): { eventId: string; key: string; kind: "lives" | "team" } | null {
  throw new Error(`DMS1: directorLink is not built yet (${input.length})`);
}
