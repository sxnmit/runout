// A league team invite: /leagues/team/join#<code>. The join code rides in the link's fragment,
// which a browser never sends to a server and Expo Router never puts in route params, so the
// join screen reads the whole opened address and passes it here.
// PL8 (tests/pl8-contract.md, line 1).

import { LINK_HOST, linkHosts } from "../../lib/links.ts";

export const INVITE_PATH = "/leagues/team/join";

/** The shape of a join code (the server makes 12 URL-safe characters and takes 8 to 64). */
const CODE = /^[A-Za-z0-9_-]{8,64}$/;

/** The code in a link's fragment ("#abc" or "#code=abc"), or null. */
function codeFromHash(hash: string): string | null {
  let raw: string;
  try {
    raw = decodeURIComponent(hash.replace(/^#/, "").replace(/^code=/, "")).trim();
  } catch {
    // A broken %-escape: not a code anyone was sent.
    return null;
  }
  return CODE.test(raw) ? raw : null;
}

/** The join code from an invite link (https on LINK_HOST or runout://) or a pasted bare code, else null. */
export function inviteCodeFrom(input: string): string | null {
  const text = input.trim();
  if (CODE.test(text)) return text;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    // Not an address and not a code: nothing to join with.
    return null;
  }
  // Only Runout's own links: a look-alike site's link never fills the join form.
  const path =
    url.protocol === "https:" && url.host === LINK_HOST
      ? url.pathname.replace(/\/+$/, "")
      : url.protocol === "runout:"
        ? `/${url.host}${url.pathname}`.replace(/\/+$/, "")
        : null;
  if (path !== INVITE_PATH || url.username || url.password) return null;
  return codeFromHash(url.hash);
}

/**
 * Hands back the join code read from the address that opened the join screen, and has that
 * address forgotten when it held one. On a phone the address is the app's cached deep link,
 * which stays until cleared, so without this a later "Join with a code" visit refills an old
 * invite. Pass inviteCodeFrom's answer and expo-linking's clearInitialURL.
 */
export function takeOpenedInvite(code: string | null, forget: () => void): string | null {
  if (code) forget();
  return code;
}

/** The invite link a captain shares: https://LINK_HOST/leagues/team/join#<code>. */
export const inviteLink = (code: string): string => `https://${LINK_HOST}${INVITE_PATH}#${encodeURIComponent(code)}`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The league (and season, when the link names one) in a pasted league link: the web's
 * https://<Runout host>/leagues/<league>, the app's /leagues/<league>/<season>, the same with
 * runout://, or a bare league id. A Runout host is the claimed LINK_HOST or this build's own
 * https web site (lib/links.ts linkHosts, as event links use), so the web build takes a link
 * copied from the site it runs on. Null for any other host or path.
 */
export function leagueLinkFrom(input: string, hosts: ReadonlySet<string> = linkHosts()): { leagueId: string; seasonId: string | null } | null {
  const text = input.trim();
  if (UUID.test(text)) return { leagueId: text.toLowerCase(), seasonId: null };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    // Not an address and not an id.
    return null;
  }
  const path =
    url.protocol === "https:" && hosts.has(url.host) ? url.pathname : url.protocol === "runout:" ? `/${url.host}${url.pathname}` : null;
  if (path === null || url.username || url.password) return null;
  const parts = path.replace(/\/+$/, "").split("/").slice(1);
  if (parts[0] !== "leagues" || parts.length < 2 || parts.length > 3 || !UUID.test(parts[1])) return null;
  if (parts.length === 3 && !UUID.test(parts[2])) return null;
  return { leagueId: parts[1].toLowerCase(), seasonId: parts[2]?.toLowerCase() ?? null };
}
