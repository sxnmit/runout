// The admin hall pages screen's logic (/admin/halls, components/admin.tsx):
// find a hall page by its link or id, see which venue account it is linked to,
// and clear that link (decision 0036, D-L02: the admin's recovery when the
// account's owners can't, for example a link set by someone who has left).
// Kept pure so tests run it with fake calls. Clearing is two steps: ask() only
// opens a question that says what changes; confirm() sends it, once. The
// server checks again that the caller is an admin and writes the clear to the
// audit log ('venue.profile_unlinked', by 'admin').

import type { VenueAccountReply, VenueDetailReply } from "@runout/api/venue-finder-contract";

type Call<T> = { ok: true; data: T } | { ok: false; code: string; message: string; field: string | null; status: number };

export type HallCalls = {
  /** GET /api/v1/venue-profiles/:id, signed in as the admin (who also sees hidden ones). */
  get(id: string): Promise<Call<VenueDetailReply>>;
  /** DELETE /api/v1/admin/venue-profiles/:id/account. */
  unlinkHallAccount(id: string): Promise<Call<VenueAccountReply>>;
};

export type FoundHall = { id: string; name: string; city: string; hidden: boolean; venueAccountId: string | null };

export type HallsView = {
  found: FoundHall | null;
  /** The clear is waiting for a yes. */
  asking: boolean;
  busy: boolean;
  note: { kind: "done" | "error"; text: string } | null;
};

export const START: HallsView = { found: null, asking: false, busy: false, note: null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const BAD_LINK = "That isn't a hall page's link. Open the hall's page on Runout and copy its address, or paste its id.";
export const NO_HALL = "There's no hall page with that link.";
export const NOT_LINKED = "This hall page isn't linked to a venue account. Nothing to clear.";

/**
 * The hall page id in a pasted link (any address whose path is /venues/<id>, as only
 * the id is sent on, to Runout's own server) or a bare id. Null for anything else.
 */
export function hallIdFrom(input: string): string | null {
  const text = input.trim();
  if (UUID.test(text)) return text.toLowerCase();
  let path: string;
  try {
    path = new URL(text).pathname;
  } catch {
    return null;
  }
  const m = /^\/venues\/([^/]+)\/?$/.exec(path);
  return m && UUID.test(m[1]) ? m[1].toLowerCase() : null;
}

/** The question before the clear: which hall, which account, and what it means. */
export function describeUnlink(h: FoundHall): string {
  return `Clear ${h.name}'s link to venue account ${h.venueAccountId}? The hall page stays up, but stops showing that venue's membership plans. An owner of a venue account can link it again from the hall page. This is written to the audit log.`;
}

export function hallsController(calls: HallCalls, emit: (view: HallsView) => void, initial: HallsView = START) {
  let view = initial;
  const set = (next: Partial<HallsView>) => {
    view = { ...view, ...next };
    emit(view);
  };
  const read = async (id: string): Promise<{ ok: true; hall: FoundHall } | { ok: false; text: string }> => {
    const r = await calls.get(id);
    if (!r.ok) return { ok: false, text: r.code === "not-found" ? NO_HALL : r.message };
    const v = r.data.venue;
    return { ok: true, hall: { id: v.id, name: v.name, city: v.city, hidden: v.hidden, venueAccountId: v.venueAccountId } };
  };

  return {
    get view() {
      return view;
    },

    async find(words: string) {
      if (view.busy) return;
      const id = hallIdFrom(words);
      if (!id) return set({ found: null, asking: false, note: { kind: "error", text: BAD_LINK } });
      set({ busy: true, asking: false, note: null });
      const r = await read(id);
      if (!r.ok) return set({ busy: false, found: null, note: { kind: "error", text: r.text } });
      set({ busy: false, found: r.hall, note: r.hall.venueAccountId ? null : { kind: "done", text: NOT_LINKED } });
    },

    /** Opens the question. Sends nothing. */
    ask() {
      if (view.busy || !view.found?.venueAccountId) return;
      set({ asking: true, note: null });
    },

    cancel() {
      if (view.busy) return;
      set({ asking: false });
    },

    /** Sends the clear the question showed, once; then reads the hall page again, so what shows is the server's. */
    async confirm() {
      const hall = view.found;
      if (!view.asking || !hall || view.busy) return;
      set({ busy: true });
      const r = await calls.unlinkHallAccount(hall.id);
      if (!r.ok) return set({ busy: false, asking: false, note: { kind: "error", text: r.code === "not-found" ? NO_HALL : r.message } });
      const again = await read(hall.id);
      set({
        busy: false,
        asking: false,
        found: again.ok ? again.hall : { ...hall, venueAccountId: r.data.venueAccountId },
        note: { kind: "done", text: `${hall.name} is no longer linked to a venue account.` },
      });
    },
  };
}
