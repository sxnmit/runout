// Two small pieces for member prices on events (memberships journey 4):
// reading an event's id and director key from the director's link, so a venue
// owner or manager who runs the event can put it at their venue, and the words
// the sign-up page shows a member. Pure: no storage, no fetch.

const EVENT_ID = /^[a-z0-9]{6,16}$/;

/**
 * The event id and director key in a director link
 * (`https://host/<route>/<id>#k=<key>`, as use-event.ts's share makes it), or
 * null when the text is not one. Only the last path part and the #k= part are
 * read; the host is not checked, since the server checks the key itself.
 */
export function parseDirectorLink(text: string): { eventId: string; key: string } | null {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const eventId = url.pathname.replace(/\/+$/, "").split("/").pop() ?? "";
  if (!EVENT_ID.test(eventId)) return null;
  const key = new URLSearchParams(url.hash.replace(/^#/, "")).get("k");
  if (!key || key.length < 16 || key.length > 200) return null;
  return { eventId, key };
}

/** Dollars (the event's entryFee) as whole cents, or null when it isn't a usable amount. */
export function entryCents(entryFee: unknown): number | null {
  if (typeof entryFee !== "number" || !Number.isFinite(entryFee) || entryFee < 0) return null;
  const cents = Math.round(entryFee * 100);
  return cents <= 10_000_000 ? cents : null;
}

const dollars = (cents: number) => `$${cents % 100 === 0 ? cents / 100 : (cents / 100).toFixed(2)}`;

/**
 * What the sign-up page says to a member, or null when there is nothing to
 * add (not a member there, or no saving). The host still collects the entry,
 * so it says to show the membership.
 */
export function memberPriceLine(price: { cents: number; member: boolean; venueName: string | null }, fullCents: number): string | null {
  if (!price.member || price.cents >= fullCents) return null;
  const where = price.venueName ? ` at ${price.venueName}` : "";
  return `Member price${where}: ${dollars(price.cents)} (you save ${dollars(fullCents - price.cents)}). Show your membership to the host when you pay.`;
}
