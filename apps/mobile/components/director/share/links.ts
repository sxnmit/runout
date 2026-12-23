// The four links of an event the director shares (DMS2, journey D1), built in one place, with
// the web's paths (apps/events/lib/use-event.ts share): the sign-up page /join/<id>, the live
// view /live/<id>, the big-screen board /live/<id>/board, and the director link /t/<id> with
// the key after the hash mark, which lib/links.ts directorLink reads back. The director link is
// the only address in director code that carries the key, and it is only ever handed to the
// share sheet behind DIRECTOR_WARNING: never a route, a request, a log or a QR code.
// The sign-up and live links are the web addresses the app claims (lib/links.ts LINK_PATHS);
// on a phone with the app they open its check screen first, /open/<id>?from=join or ?from=live.
// Pure: no React Native import, so Node tests run it.

import { LINK_HOST } from "../../../lib/links.ts";
import { isEventId } from "../../../lib/director/store.ts";

export type LinkName = "signup" | "live" | "board" | "director";
/** Only public links get a QR code. The director link never does: it would put the key on a screen anyone can photograph. */
export type QrLinkName = Exclude<LinkName, "director" | "board">;

export type EventLinks = Record<LinkName, string>;

/** The event's links on the site the app claims (LINK_HOST). Throws on an id that isn't an event id (a bug in the caller). */
export function eventLinks(id: string, key: string, host: string = LINK_HOST): EventLinks {
  if (!isEventId(id)) throw new TypeError("Not an event id");
  const site = `https://${host}`;
  const live = `${site}/live/${id}`;
  const director = new URL(`${site}/t/${id}`);
  director.hash = new URLSearchParams([["k", key]]).toString();
  return { signup: `${site}/join/${id}`, live, board: `${live}/board`, director: director.toString() };
}

export const DIRECTOR_WARNING =
  "Anyone with this link can run the event: add and remove players, report results and mark who paid. Send it only to someone you trust to run it with you.";

export type ShareItem = { name: LinkName; label: string; hint: string; button: string };

/** In screen order. The words say what each page is for. */
export const SHARE_ITEMS: ShareItem[] = [
  { name: "signup", label: "Sign-up page", hint: "Players sign up here once sign-ups are open on the Sign-ups tab.", button: "Share sign-up link" },
  { name: "live", label: "Live view", hint: "Standings and matches as they happen, for players and anyone watching.", button: "Share live view" },
  { name: "board", label: "Big-screen board", hint: "Open it on the venue's TV.", button: "Share board link" },
  { name: "director", label: "Director link", hint: DIRECTOR_WARNING, button: "Share director link" },
];

export const QR_ITEMS: { name: QrLinkName; label: string; scanHint: string }[] = [
  { name: "signup", label: "Sign-up QR code", scanHint: "Scan to sign up" },
  { name: "live", label: "Live view QR code", scanHint: "Scan for the live view" },
];

export const BRIGHTNESS_HINT = "Turn your screen brightness up so the code scans from further away.";

export const NOT_ONLINE_YET =
  "These links work once the event has saved online. It's kept on this phone and saves on its own when there's a connection.";

/** True once the server holds the event (any saved revision), so its links open for others. */
export const isOnline = (saved: { rev?: number }) => (saved.rev ?? 0) > 0;

/** What the share sheet gets for one link: the event's name as the title, and the link in the message (Android shows only the message). */
export function shareContent(name: LinkName, links: EventLinks, eventName: string): { title: string; message: string; url: string } {
  const item = SHARE_ITEMS.find((i) => i.name === name);
  const title = eventName.trim() || "Runout event";
  const url = links[name];
  return { title, message: `${title}, ${item ? item.label.toLowerCase() : "link"}: ${url}`, url };
}

/**
 * React Native's Share.share content for this platform. iOS shares `url` as a link and
 * `message` beside it, so the message there is only the words; Android shares only `message`,
 * so the link goes in it; the web's share sheet takes the url on its own.
 */
export function sharePayload(os: string, content: { title: string; message: string; url: string }): { title: string; message: string; url?: string } {
  if (os === "ios") return { title: content.title, message: content.title, url: content.url };
  if (os === "web") return { title: content.title, message: content.title, url: content.url };
  return { title: content.title, message: content.message };
}
