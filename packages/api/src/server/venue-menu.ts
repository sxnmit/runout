// The menu and orders through the server (POS3, issue #55 on the server
// path): the venue's menu, and the food and drink on a tab. The caller is a
// verified user id (staff-token.ts); what they may do is menuRefusal in
// @runout/domain/venue-menu, asked with their role read in the same
// transaction as the step (packages/db/src/venue-menu-store.ts), before
// anything else is read. Names are cleaned and limited here; stock, a hidden
// item, a closed tab and a line already taken off are decided again by 0222's
// functions under their row locks, and their words (the domain's) come back as
// the answer. A tab, item or line the venue doesn't have answers not-found
// naming the field. Tabs come back as the floor sends them (venue-floor.ts's
// tabOf). No HTTP here (venue-menu-handle.ts) and no SQL.

import { NO_SUCH_VENUE, VENUE_ARCHIVED } from "@runout/domain/venue-floor";
import { isVenueRole } from "@runout/domain/venue-access";
import {
  checkMenuText,
  checkVoidReason,
  ITEM_HIDDEN,
  LINE_ALREADY_REMOVED,
  MAX_VOID_REASON,
  MENU_MANAGERS_ONLY,
  menuRefusal,
  TAB_CLOSED,
  VOID_REASON_NEEDED,
  type MenuAction,
} from "@runout/domain/venue-menu";
import type { MenuCalls, MenuItemRow, Store, TabLineStep } from "@runout/db/server";
import type { AddLineBody, AddMenuItemBody, ChangeLineBody, ChangeMenuItemBody, MenuItem, MenuItemReply, MenuReply, TabLineReply, VoidLineBody } from "../venue-menu-contract.ts";
import { codeOf } from "./http.ts";
import { tabLineOf, tabOf } from "./venue-floor.ts";

export type MenuRefused = { ok: false; code: "not-found" | "forbidden" | "invalid" | "conflict"; message: string; field?: string };
export type MenuOutcome<T> = { ok: true; reply: T } | MenuRefused;

/** Who is asking, where, and the server's clock (milliseconds) a tab's table time is read at. */
export type MenuInput = { store: Store; venueId: string | null; userId: string; now: number };

const RAISED = "P0001"; // 0222's `raise exception` in the domain's words
const NO_ROW = "P0002"; // 0222's "no such tab or item at this venue"
const NO_RIGHT = "42501"; // 0222's own role check: a role changed between the read and the step

/** 0222's words for a row the venue doesn't have, by the field they are about. */
const NOT_FOUND: Record<string, [field: string, what: string]> = {
  "No such tab at this venue.": ["tabId", "tab"],
  "No such menu item at this venue.": ["menuItemId", "menu item"],
};
/** 0222's refusals as things stand, and 0224's for a venue archived mid-step: the domain's words, answered as they are. */
const CONFLICTS = new Set([TAB_CLOSED, ITEM_HIDDEN, LINE_ALREADY_REMOVED, VENUE_ARCHIVED]);
const STOCK = /^(That item is sold out\.|Only \d+ left\.)$/;
/** 0222's words for a void reason it won't keep (the server checks first, so only a race with a changed rule gets here). */
const REASONS = new Set([VOID_REASON_NEEDED, `A reason can be at most ${MAX_VOID_REASON} characters.`]);

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String(e.message) : "");
const refused = (code: MenuRefused["code"], message: string, field?: string): MenuRefused => ({ ok: false, code, message, ...(field ? { field } : {}) });
const missing = (field: string, what: string) => refused("not-found", `There is no such ${what} at this venue.`, field);

/** A database refusal as an answer, or null when it is not one of ours (then it is a server error). */
function answerOf(e: unknown, action: MenuAction): MenuRefused | null {
  const code = codeOf(e);
  if (code === NO_RIGHT) return action === "change-menu" ? refused("forbidden", MENU_MANAGERS_ONLY) : refused("not-found", NO_SUCH_VENUE);
  const message = messageOf(e);
  if (code === NO_ROW) {
    const found = NOT_FOUND[message];
    return found ? missing(...found) : null;
  }
  if (code !== RAISED) return null;
  if (CONFLICTS.has(message) || STOCK.test(message)) return refused("conflict", message);
  if (REASONS.has(message)) return refused("invalid", message, "reason");
  return null;
}

/**
 * One step at the venue's menu: refused for the caller's role first (no role,
 * or no such venue, is NO_SUCH_VENUE; staff changing the menu is
 * MENU_MANAGERS_ONLY), then `fn` with the calls; 0222's refusals become answers.
 * Null: this store has no menu part (use-legacy).
 */
async function atMenu<T>(input: MenuInput, action: MenuAction, fn: (calls: MenuCalls) => Promise<MenuOutcome<T>>): Promise<MenuOutcome<T> | null> {
  const { store, venueId, userId } = input;
  if (!store.menu) return null;
  if (venueId === null) return refused("not-found", NO_SUCH_VENUE);
  const byRole = (role: string | null): MenuRefused | undefined => {
    const no = menuRefusal(isVenueRole(role) ? role : null, action);
    return no === null ? undefined : refused(no.code, no.message);
  };
  try {
    return await store.menu.atMenu(venueId, userId, byRole, fn);
  } catch (e) {
    const answer = answerOf(e, action);
    if (answer) return answer;
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Replies
// ---------------------------------------------------------------------------

const iso = (ms: number) => new Date(ms).toISOString();
const itemOf = (m: MenuItemRow): MenuItem => ({ ...m });

/** Compares two strings by Unicode code point (not UTF-16 unit), so every server sorts alike. */
function byCodePoint(a: string, b: string): number {
  const x = [...a];
  const y = [...b];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = (x[i].codePointAt(0) as number) - (y[i].codePointAt(0) as number);
    if (d !== 0) return d;
  }
  return x.length - y.length;
}

/** By sort order, then name (by code point), then id. */
const menuOrder = (a: MenuItem, b: MenuItem) => a.sortOrder - b.sortOrder || byCodePoint(a.name, b.name) || byCodePoint(a.menuItemId, b.menuItemId);

const stepReply = (s: TabLineStep, now: number): TabLineReply => ({ line: tabLineOf(s.line), item: itemOf(s.item), tab: tabOf(s.tab, now), asOf: iso(now) });

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

const isRefused = (x: unknown): x is MenuRefused => typeof x === "object" && x !== null && (x as MenuRefused).ok === false;

/** An item's name or category as typed: cleaned and limited by checkMenuText, or the 400 naming the field. */
function menuText(raw: string | null | undefined, kind: "name" | "category"): MenuRefused | string | null {
  const checked = checkMenuText(raw, kind);
  return checked.ok ? checked.label : refused("invalid", checked.message, kind);
}

// ---------------------------------------------------------------------------
// The steps
// ---------------------------------------------------------------------------

/** GET .../menu (any staff): every item, shown and hidden, in the venue's currency. */
export function readMenu(input: MenuInput): Promise<MenuOutcome<MenuReply> | null> {
  return atMenu(input, "read-menu", async (calls) => {
    const m = await calls.read();
    if (m === null) return refused("not-found", NO_SUCH_VENUE);
    return { ok: true, reply: { venueId: m.venueId, currency: m.currency, items: m.items.map(itemOf).sort(menuOrder) } };
  });
}

/** POST .../menu (owner, manager): shown, unlimited and first in order unless said otherwise; always in the venue's currency. */
export async function addMenuItem(input: MenuInput & { body: AddMenuItemBody }): Promise<MenuOutcome<MenuItemReply> | null> {
  const { body } = input;
  const name = menuText(body.name, "name");
  if (isRefused(name)) return name;
  const category = menuText(body.category, "category");
  if (isRefused(category)) return category;
  return atMenu(input, "change-menu", async (calls) => {
    const item = await calls.addItem({
      name: name as string,
      category,
      priceCents: body.priceCents,
      available: body.available ?? true,
      stockQuantity: body.stockQuantity ?? null,
      sortOrder: body.sortOrder ?? 0,
    });
    return { ok: true, reply: { item: itemOf(item) } };
  });
}

/**
 * PATCH .../menu/:itemId (owner, manager): fields left out keep their values.
 * Only the named fields are sent and 0222 takes the rest from the row as its
 * update finds it, so an add taking stock at the same moment is never undone
 * by a price change. A stock count is set outright; null makes it unlimited.
 */
export async function changeMenuItem(input: MenuInput & { itemId: string | null; body: ChangeMenuItemBody }): Promise<MenuOutcome<MenuItemReply> | null> {
  const { body } = input;
  const name = "name" in body ? menuText(body.name, "name") : undefined;
  if (isRefused(name)) return name;
  const category = "category" in body ? menuText(body.category, "category") : undefined;
  if (isRefused(category)) return category;
  return atMenu(input, "change-menu", async (calls) => {
    if (input.itemId === null) return missing("itemId", "menu item");
    const item = await calls.changeItem(input.itemId, {
      ...(name === undefined ? {} : { name: name as string }),
      ...(category === undefined ? {} : { category }),
      ...(body.priceCents === undefined ? {} : { priceCents: body.priceCents }),
      ...(body.available === undefined ? {} : { available: body.available }),
      ...("stockQuantity" in body ? { stockQuantity: body.stockQuantity ?? null } : {}),
      ...(body.sortOrder === undefined ? {} : { sortOrder: body.sortOrder }),
    });
    if (item === null) return missing("itemId", "menu item");
    return { ok: true, reply: { item: itemOf(item) } };
  });
}

/** POST .../tabs/:tabId/lines (any staff): an item on an open tab at its price now, its stock taken in the same step. */
export function addTabLine(input: MenuInput & { tabId: string | null; body: AddLineBody }): Promise<MenuOutcome<TabLineReply> | null> {
  return atMenu(input, "add-line", async (calls) => {
    if (input.tabId === null) return missing("tabId", "tab");
    const step = await calls.addLine(input.tabId, input.body.menuItemId.toLowerCase(), input.body.quantity ?? 1);
    return { ok: true, reply: stepReply(step, input.now) };
  });
}

/**
 * DELETE .../tabs/:tabId/lines/:lineId (any staff): void a line on an open
 * tab, with a reason (decisions.md, Dec 23 POS3). Its stock is put back; the
 * row stays with who, when and why. The reason is never in the reply.
 */
export async function removeTabLine(input: MenuInput & { tabId: string | null; lineId: string | null; body: VoidLineBody }): Promise<MenuOutcome<TabLineReply> | null> {
  const reason = checkVoidReason(input.body.reason);
  if (!reason.ok) return refused("invalid", reason.message, "reason");
  return atMenu(input, "remove-line", async (calls) => {
    if (input.tabId === null) return missing("tabId", "tab");
    if (input.lineId === null) return missing("lineId", "line");
    const step = await calls.removeLine(input.tabId, input.lineId, reason.label as string);
    if (step === null) return missing("lineId", "line");
    return { ok: true, reply: stepReply(step, input.now) };
  });
}

/**
 * PATCH .../tabs/:tabId/lines/:lineId (any staff): a line's new quantity while
 * its tab is open (decisions.md, Dec 23 POS3). The price stays; stock follows
 * (0222 decides hidden and not enough left under the item's lock); every
 * change is logged with who and when; the same quantity again writes nothing.
 */
export function changeTabLine(input: MenuInput & { tabId: string | null; lineId: string | null; body: ChangeLineBody }): Promise<MenuOutcome<TabLineReply> | null> {
  return atMenu(input, "remove-line", async (calls) => {
    if (input.tabId === null) return missing("tabId", "tab");
    if (input.lineId === null) return missing("lineId", "line");
    const step = await calls.changeLine(input.tabId, input.lineId, input.body.quantity);
    if (step === null) return missing("lineId", "line");
    return { ok: true, reply: stepReply(step, input.now) };
  });
}
