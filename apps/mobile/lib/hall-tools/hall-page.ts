// A hall page's editor on the phone (/venues/manage/hall/<id>): its public listing (name,
// address, map spot, hours, tables, contact, photos, about) and whether the finder shows it.
// The same routes and the same form as the web's editor (apps/events/components/venues.tsx,
// @runout/api/venue-form):
//   GET /api/v1/venue-profiles/:id          the page, and canEdit (its owner or a Runout admin)
//   PUT /api/v1/venue-profiles/:id          the whole page, checked by the server field by field
//   PUT /api/v1/venue-profiles/:id/hidden   { hidden } hide it from the finder, or list it again
// Posting events, linking the venue account behind its plans, the hall's leagues and deleting
// the page stay on the web for now (the screen links there).

import type { VenueChangedReply, VenueDetailReply, VenueProfile } from "@runout/api/venue-finder-contract";
import { bodyOf, formOf, type VenueForm } from "@runout/api/venue-form";
import type { ApiCall } from "../api.ts";
import { failedLoad, HALL_PATHS, NOT_HALL_OWNER_WORDS, OFF_WORDS, problemOf, type HallDeps, type Load, type Problem } from "./common.ts";

export type HallPageState = {
  load: Load<{ venue: VenueProfile }>;
  /** What the boxes hold; null until the page is read. */
  form: VenueForm | null;
  busy: boolean;
  said: string | null;
  problem: Problem | null;
};

export const HALL_START: HallPageState = { load: { kind: "loading" }, form: null, busy: false, said: null, problem: null };

/** Whether a problem is about a field: the server names "tables.9ft" for a table box, "hours.2" for a day. */
export const problemFor = (problem: Problem | null, field: string): string | null =>
  problem && problem.field !== null && (problem.field === field || problem.field.startsWith(`${field}.`)) ? problem.message : null;

/** A problem no box shows (no field, or one the form has no box for): shown above the Save button. */
export const FORM_FIELDS = ["name", "addressLine", "city", "region", "postalCode", "latitude", "longitude", "timezone", "hours", "tables", "phone", "email", "website", "photos", "about"] as const;
export const looseProblem = (problem: Problem | null): string | null =>
  problem && !FORM_FIELDS.some((f) => problemFor(problem, f) !== null) ? problem.message : null;

/** "HH:MM" in 24 hours, as the server takes hours. */
export const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export type HallPageDeps = HallDeps & { hallId: string };

export function createHallPage(deps: HallPageDeps, emit: (s: HallPageState) => void, first: HallPageState = HALL_START) {
  let state: HallPageState = deps.signInOn ? first : { ...first, load: { kind: "off", message: OFF_WORDS } };
  let reading = false;
  let gen = 0;
  // Something typed since the boxes were last filled from the server's copy. While it is, no
  // reread replaces the boxes: the screen rereads every time it comes back into view (after
  // "See the public page", say), and that must never wipe what the owner typed.
  let edited = false;
  const set = (patch: Partial<HallPageState>) => {
    state = { ...state, ...patch };
    emit(state);
  };

  /**
   * Reads the page. The boxes start from the server's copy unless something is typed in them
   * (or `keepForm`, a reread after Hide): then what's typed stays.
   */
  async function load(keepForm = false): Promise<void> {
    if (!deps.signInOn) return emit(state);
    if (reading) return;
    reading = true;
    const g = gen;
    if (state.load.kind !== "ready") set({ load: { kind: "loading" } });
    const reply = await deps.api.get<VenueDetailReply>(HALL_PATHS.hall(deps.hallId), { auth: "required" });
    if (g !== gen) return;
    reading = false;
    if (!reply.ok) {
      const gone = reply.code === "not-found" || reply.code === "forbidden" || reply.code === "not-signed-in";
      if (gone) edited = false;
      return set({ load: failedLoad(reply, state.load, NOT_HALL_OWNER_WORDS), ...(gone ? { form: null } : {}) });
    }
    // A public page anyone can read: only its owner (or an admin) gets the editor.
    if (!reply.data.canEdit) {
      edited = false;
      return set({ load: { kind: "not-allowed", message: NOT_HALL_OWNER_WORDS }, form: null });
    }
    const keep = (keepForm || edited) && state.form !== null;
    set({ load: { kind: "ready", data: { venue: reply.data.venue }, stale: null }, form: keep ? state.form : formOf(reply.data.venue) });
  }

  function change(patch: Partial<VenueForm>) {
    if (!state.form) return;
    edited = true;
    set({ form: { ...state.form, ...patch }, said: null });
  }

  async function step<T>(send: () => Promise<ApiCall<T>>, done: string, keepForm: boolean): Promise<boolean> {
    if (state.busy || state.load.kind !== "ready") return false;
    const g = gen;
    set({ busy: true, said: null, problem: null });
    const reply = await send();
    if (g !== gen) return false;
    if (!reply.ok) {
      set({ busy: false, problem: problemOf(reply) });
      if (reply.code === "not-signed-in") {
        edited = false;
        set({ load: { kind: "signed-out" }, form: null });
      }
      return false;
    }
    set({ busy: false, said: done });
    // Saved: the boxes take the server's copy of what was just sent.
    if (!keepForm) edited = false;
    await load(keepForm);
    return true;
  }

  async function save(): Promise<boolean> {
    const form = state.form;
    if (!form) return false;
    const bad = form.days.findIndex((d) => d.open && (!TIME.test(d.from.trim()) || !TIME.test(d.to.trim())));
    if (bad >= 0) {
      set({ problem: { message: "Type each time as hours and minutes on a 24-hour clock, like 18:00 or 02:00.", field: `hours.${bad}` }, said: null });
      return false;
    }
    const tidy: VenueForm = { ...form, days: form.days.map((d) => ({ ...d, from: d.from.trim(), to: d.to.trim() })) };
    return step(() => deps.api.put<VenueChangedReply>(HALL_PATHS.hall(deps.hallId), bodyOf(tidy), { auth: "required" }), "Saved. The public page shows it now.", false);
  }

  async function setHidden(hidden: boolean): Promise<boolean> {
    const v = state.load.kind === "ready" ? state.load.data.venue : null;
    if (!v || v.hidden === hidden) return false;
    return step(
      () => deps.api.put<VenueChangedReply>(HALL_PATHS.hallHidden(deps.hallId), { hidden }, { auth: "required" }),
      hidden ? "Hidden. It no longer shows in the finder." : "Listed again. It shows in the finder.",
      true,
    );
  }

  /** Someone signed in or out: the last person's page and typing go before reading again. */
  async function reset(): Promise<void> {
    if (!deps.signInOn) return;
    gen += 1;
    reading = false;
    edited = false;
    set({ ...HALL_START });
    await load();
  }

  return { load, change, save, setHidden, reset, state: () => state };
}

export type HallPageController = ReturnType<typeof createHallPage>;
