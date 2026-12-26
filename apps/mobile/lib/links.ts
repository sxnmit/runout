// The links the phone app opens: its own runout:// links, and the web addresses it claims
// (iOS universal links, Android app links). Each web address is a page of apps/events, so a
// link someone shares opens the app when it is installed and the same page in a browser when
// it isn't. app.json and apps/events/lib/app-links.ts list the same paths;
// tests/links.test.ts checks app.json, this list and both apps' routes agree.
//
// Every event link goes through /open/<id> first, which checks the event still exists and
// then opens /event/<id> (or Not found). A shared drill (/practice/shared/<token>) opens the
// phone's /drills/shared/<token>, and a league page (/leagues/<id>) the league screen.
// Nothing here ever opens an address outside Runout.
import { parseShareToken } from "@runout/domain/drills";
import { apiBase } from "./api.ts";
import type { Fetched } from "./public-event.ts";
import { eventIdFrom } from "./standings.ts";

/**
 * The site whose links the app claims. TODO(Sunny): the dev deployment until Runout has its
 * own domain; change it here, in app.json and in the web app's link files together.
 */
export const LINK_HOST = "runout-dev.vercel.app";

/**
 * Runout's web site: where the app opens the pages it doesn't draw itself (the privacy
 * notice, the terms, the web account page) and the origin of any web link it builds.
 *   - EXPO_PUBLIC_RUNOUT_WEB_URL, when set to an origin the app may use (https, or http on a
 *     local network for Expo's dev server; checked like the server address in lib/api.ts).
 *   - Else, on the web build, the page's own origin: apps/events serves the web build, so its
 *     /privacy and /terms are on the same site (a runout-dev preview, say).
 *   - Else https://<LINK_HOST>, the site whose links the phone app claims.
 * A setting that isn't a usable origin is ignored rather than sending people somewhere odd.
 */
export function webOrigin(setting: string | undefined | null, pageOrigin: string | undefined | null): string {
  return apiBase(setting) ?? apiBase(pageOrigin) ?? `https://${LINK_HOST}`;
}

/** The page's own origin on the web build; a phone build has no page, so none. */
const pageOrigin = (): string | null => (typeof location !== "undefined" && typeof location.origin === "string" ? location.origin : null);

/**
 * This build's web site. Expo inlines EXPO_PUBLIC_ variables when it bundles the app, so this
 * must read the exact name.
 */
export const WEB_ORIGIN = webOrigin(process.env.EXPO_PUBLIC_RUNOUT_WEB_URL, pageOrigin());

/** A page of Runout's web site: webUrl("/privacy"). `path` starts with "/". */
export function webUrl(path: string, origin: string = WEB_ORIGIN): string {
  if (!path.startsWith("/") || path.startsWith("//")) throw new TypeError(`Not a site path: ${path}`);
  return `${origin}${path}`;
}

/**
 * The hosts whose https links are Runout's: the claimed link host, and this build's web site
 * when it is on https (a link the app built, shared and scanned back opens in the app too).
 */
export function linkHosts(origin: string = WEB_ORIGIN): ReadonlySet<string> {
  const site = new URL(origin);
  return new Set(site.protocol === "https:" ? [LINK_HOST, site.host] : [LINK_HOST]);
}

const LINK_HOSTS = linkHosts();

/** Where an event link whose id can't be an event goes. */
export const NOT_FOUND_PATH = "/+not-found";

export type LinkPath = {
  prefix: string;
  /** The web page and the phone screen it opens, checked by tests/links.test.ts. */
  web: string;
  app: string;
  /** "uuid": only the prefix and one id, exactly (so /leagues/new and /leagues/<id>/manage stay on the web). */
  tail?: "uuid";
};

export const LINK_PATHS: readonly LinkPath[] = [
  /** An event's live standings: /live/<event id>. */
  { prefix: "/live/", web: "app/live/[id]/page.tsx", app: "app/live/[id].tsx" },
  /** A sign-up page, which the sign-up QR code points to: /join/<event id>. */
  { prefix: "/join/", web: "app/join/[id]/page.tsx", app: "app/join/[id].tsx" },
  /** A league team invite: /leagues/team/join#<code>. */
  { prefix: "/leagues/team/join", web: "app/leagues/team/join/page.tsx", app: "app/leagues/team/join.tsx" },
  /** The reset password email's link: /account/reset#<session>. /account itself is not claimed. */
  { prefix: "/account/reset", web: "app/account/reset/page.tsx", app: "app/account/reset.tsx" },
  /** A drill someone shared: /practice/shared/<token>, the phone's /drills/shared/<token>. */
  { prefix: "/practice/shared/", web: "app/practice/shared/[token]/page.tsx", app: "app/drills/shared/[token].tsx" },
  /** A league's public page: /leagues/<league id>, with ?season=<id> when the link names one. */
  { prefix: "/leagues/", tail: "uuid", web: "app/leagues/(public)/[leagueId]/page.tsx", app: "app/leagues/[leagueId]/index.tsx" },
  /** A venue staff invite: /venue-invite#<token> (lib/hall-tools/invite.ts). */
  { prefix: "/venue-invite", web: "app/venue-invite/page.tsx", app: "app/venue-invite.tsx" },
];

/** The 36 characters of an id, as an iOS universal link component matches them (? is any one character). */
const UUID_GLOB = "????????-????-????-????-????????????";

/** The path the web app's apple-app-site-association lists for a link (apps/events/lib/app-links.ts). */
export const iosLinkPath = (l: LinkPath) => (l.tail === "uuid" ? `${l.prefix}${UUID_GLOB}` : l.prefix.endsWith("/") ? `${l.prefix}*` : l.prefix);

/** The Android intent filter's path for a link (app.json): a whole-path pattern for an id, else a prefix. */
export const androidLinkPath = (l: LinkPath): { pathPrefix: string } | { pathPattern: string } =>
  l.tail === "uuid" ? { pathPattern: `${l.prefix}${UUID_GLOB.replace(/\?/g, ".")}` } : { pathPrefix: l.prefix };

/** Which link an event was opened from: the live view, the sign-up page, or the app's own. */
export type From = "live" | "join" | "event";
export type EventLink = { eventId: string; from: From };

// Event ids are 8 random letters and digits today; this allows a little more, and nothing
// that could change the path (slashes, dots, spaces, ? or #).
const EVENT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const EVENT_SHAPED = /^\/(live|join|event)(\/|$)/;

/** The protocol, path and query of a Runout link, or null for anything else (another site, http, text). */
function parse(input: string): { scheme: boolean; path: string; search: URLSearchParams } | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol === "https:" && LINK_HOSTS.has(url.host)) return { scheme: false, path: url.pathname, search: url.searchParams };
  // runout://live/abc: the URL parser reads "live" as the host.
  if (url.protocol === "runout:") return { scheme: true, path: `/${url.host}${url.pathname}`, search: url.searchParams };
  return null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The phone screen for a shared drill or a league page link, or null when the path is
 * neither: /practice/shared/<token> opens /drills/shared/<token>; /leagues/<id> opens
 * /leagues/<id>, keeping only a ?season=<id> that is an id (and ?team=new, which opens the
 * team form as on the web). A broken token or id opens Not found, never a screen.
 */
function pageOfPath(path: string, search: URLSearchParams): string | null {
  const drill = /^\/practice\/shared\/([^/]+)\/*$/.exec(path);
  if (drill) {
    const token = parseShareToken(drill[1]);
    return token ? `/drills/shared/${token}` : NOT_FOUND_PATH;
  }
  const league = /^\/leagues\/([^/]+)\/*$/.exec(path);
  if (league && UUID.test(league[1])) {
    const q = new URLSearchParams();
    const season = search.get("season");
    if (season && UUID.test(season)) q.set("season", season.toLowerCase());
    if (q.has("season") && search.get("team") === "new") q.set("team", "new");
    const qs = q.toString();
    return `/leagues/${league[1].toLowerCase()}${qs ? `?${qs}` : ""}`;
  }
  return null;
}

/** The event a path such as /live/<id>, /join/<id> or /event/<id> names, or null. */
function eventOfPath(path: string, allowEvent: boolean): EventLink | null {
  const match = /^\/(live|join|event)\/([^/]+)\/*$/.exec(path);
  if (!match) return null;
  const from = match[1] as From;
  if (from === "event" && !allowEvent) return null;
  return EVENT_ID.test(match[2]) ? { eventId: match[2], from } : null;
}

/**
 * The event a Runout link opens: runout://event/<id>, runout://live/<id>, runout://join/<id>,
 * or https://<link host>/live/<id> and /join/<id>. Null for anything else, a look-alike site
 * included. The site has no /event/ page, so only the app's own scheme uses that shape.
 */
export function eventLink(input: string): EventLink | null {
  const link = parse(input);
  return link ? eventOfPath(link.path, link.scheme) : null;
}

/** The screen that checks an event before showing it. */
export function openPath({ eventId, from }: EventLink): string {
  return from === "event" ? `/open/${eventId}` : `/open/${eventId}?from=${from}`;
}

/**
 * The in-app path for a pasted or scanned Runout address, or null when it isn't one the app
 * opens. Only https links on Runout's own hosts (linkHosts) and runout:// links count, so a
 * look-alike site's link never opens a screen.
 */
export function appPath(input: string): string | null {
  const event = eventLink(input);
  if (event) return openPath(event);
  const link = parse(input);
  const path = link?.path.replace(/\/+$/, "");
  if (!link || !path) return null;
  const page = pageOfPath(path, link.search);
  if (page) return page === NOT_FOUND_PATH ? null : page;
  return LINK_PATHS.some((l) => !l.prefix.endsWith("/") && path === l.prefix) ? path : null;
}

/** What a scanned QR code does: open a Runout screen, or nothing at all. */
export type Scanned = { kind: "open"; path: string } | { kind: "not-runout" };

export function scanned(text: string): Scanned {
  const path = appPath(text);
  return path ? { kind: "open", path } : { kind: "not-runout" };
}

/** A link or an event id typed by hand. A bare id is checked like any link. */
export function typedPath(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  const path = appPath(text);
  if (path) return path;
  // Only a bare id: an address on another site is not a Runout link, even with /live/ in it.
  const id = eventIdFrom(text);
  return !text.includes(":") && !text.includes("/") && EVENT_ID.test(id) ? openPath({ eventId: id, from: "event" }) : null;
}


/**
 * For app/+native-intent.tsx: the path a link from outside the app (a tap on a shared link,
 * a QR code read by the phone's own camera) opens. Event links go through /open/<id>; an
 * event link with a broken id goes to Not found; anything else is left as it came, so the
 * league invite (whose code is after #) and Expo's own dev links keep working.
 */
export function systemPath(path: string): string {
  const link = path.startsWith("/") ? { scheme: true, path: path.replace(/[?#].*$/, ""), search: new URLSearchParams(/\?([^#]*)/.exec(path)?.[1] ?? "") } : parse(path);
  if (!link) return path;
  const event = eventOfPath(link.path, link.scheme);
  if (event) return openPath(event);
  // A shared drill opens the phone's drill screen; a league page its league screen.
  const page = pageOfPath(link.path, link.search);
  if (page) return page;
  return EVENT_SHAPED.test(link.path) ? NOT_FOUND_PATH : path;
}

/** What /open/<id> does once it has looked the event up. */
export type Destination = { kind: "event"; href: string } | { kind: "not-found" } | { kind: "error" };

/**
 * A deleted event, or an id that never existed, is Not found. A finished event opens on its
 * results; a live link on the live view; anything else on the event screen's first tab. The
 * tab is a hint for app/event/[id], which may ignore it.
 */
export function destination(eventId: string, from: From, fetched: Fetched): Destination {
  if (fetched.status === "missing" || fetched.status === "deleted") return { kind: "not-found" };
  if (fetched.status === "error") return { kind: "error" };
  const status = (fetched.state as { status?: unknown } | null)?.status;
  const tab = status === "done" ? "results" : from === "live" ? "live" : null;
  return { kind: "event", href: tab ? `/event/${eventId}?tab=${tab}` : `/event/${eventId}` };
}

/** A director key's shape: what newKey makes (36 characters) and room for older ones, never a short guess. */
const DIRECTOR_KEY = /^[A-Za-z0-9._~-]{16,200}$/;
const DIRECTOR_PATH = /^\/(t|team)\/([a-z0-9]{6,16})\/?$/;

/**
 * The event and key in a pasted director link: https://LINK_HOST/t/<event id> with the key
 * after the address's hash mark (lives) or /team/<event id> (team), or the same under
 * runout://. Null for anything else, a key in the query string included. appPath stays null
 * for these links, so a key never becomes an in-app route.
 */
export function directorLink(input: string): { eventId: string; key: string; kind: "lives" | "team" } | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    // Not an address: nothing to open.
    return null;
  }
  if (url.username || url.password || url.search) return null;
  const path = url.protocol === "https:" && url.host === LINK_HOST ? url.pathname : url.protocol === "runout:" ? `/${url.host}${url.pathname}` : null;
  const match = path === null ? null : DIRECTOR_PATH.exec(path);
  if (!match) return null;
  const hash = new URLSearchParams(url.hash.slice(1));
  const key = hash.get("k");
  if (key === null || !DIRECTOR_KEY.test(key) || [...hash.keys()].length !== 1) return null;
  return { eventId: match[2], key, kind: match[1] === "team" ? "team" : "lives" };
}
