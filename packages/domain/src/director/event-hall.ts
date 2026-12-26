// A director puts their own event at a hall (docs/decisions/0050-event-at-a-hall.md). The
// director picks a hall from the hall finder, from the event itself; the hall's owner or a
// manager is put there at once, anyone else's request waits for the hall's owner or managers
// to say yes or no in the app. Nobody is emailed or texted. The web (apps/events) and the
// phone (apps/mobile) share this file: the words each screen shows, which halls can be picked,
// and the steps, with every call passed in so Node tests run it.
//
// Member prices are not worked out here or changed: an event at a hall gets them as before
// (GET /api/v1/memberships/events/:id/price).

/** Where the event is and its last request (POST /api/v1/memberships/events/:id/hall). */
export type HallView = {
  venue: { venueId: string; venueName: string } | null;
  request: { venueId: string; venueName: string; status: "waiting" | "accepted" | "refused"; askedAt: number; answeredAt: number | null } | null;
};

/** A hall from the hall finder: its page, and the venue account that runs it (null when its staff linked none). */
export type HallChoice = { id: string; name: string; city: string; addressLine: string; venueAccountId: string | null };

/** A request waiting at a hall, as its owner and managers see it. */
export type HallRequestItem = { eventId: string; name: string; date: string; askedAt: number };

/** What a call answers: the apps' clients, reduced to what these steps read. */
export type Answer<T> = { ok: true; data: T } | { ok: false; message: string; status: number };

export type HallSummary = {
  kind: "at" | "waiting" | "refused" | "none";
  title: string;
  detail: string;
};

const MEMBER_LINE = "Its members see their member price on the sign-up page.";
export const NOBODY_TOLD = "Nobody is emailed or texted. The hall sees the event's name and date, never who asked.";
export const SIGN_IN_TO_ASK = "Sign in to ask a hall. The hall sees the event's name and date, never who you are.";
export const NO_ACCOUNT_HALL = "Can't take Runout events yet";
export const NOT_DIRECTOR = "Only this event's director can put it at a hall.";

/** What the event's hall card says. `day` writes a time as a short date. */
export function hallSummary(view: HallView, day: (ms: number) => string): HallSummary {
  const { venue, request } = view;
  if (request?.status === "waiting") {
    const stays = venue ? ` Until then it stays at ${venue.venueName}.` : "";
    return {
      kind: "waiting",
      title: `Waiting for ${request.venueName}`,
      detail: `Asked ${day(request.askedAt)}. Its owner or a manager says yes or no in the Runout app, and you'll see it here.${stays}`,
    };
  }
  if (venue) return { kind: "at", title: `At ${venue.venueName}`, detail: MEMBER_LINE };
  if (request?.status === "refused") {
    return {
      kind: "refused",
      title: `${request.venueName} said no`,
      detail: `${request.answeredAt === null ? "" : `On ${day(request.answeredAt)}. `}Ask another hall, or ask them again after a day.`,
    };
  }
  return { kind: "none", title: "Not at a hall", detail: "Put it at the hall you're playing at, so that hall's members see their member price on the sign-up page." };
}

/** What to say after asking. */
export function askedWords(status: "linked" | "waiting" | "already", venueName: string): string {
  if (status === "linked") return `It's at ${venueName} now. You run that hall, so it went straight there.`;
  if (status === "already") return `It's already at ${venueName}.`;
  return `Asked ${venueName}. Its owner or a manager says yes or no in the app. Nobody is emailed or texted.`;
}

/** Why a hall from the finder can't be picked, or null when it can. */
export const choiceNote = (c: HallChoice): string | null => (c.venueAccountId ? null : NO_ACCOUNT_HALL);

/** Halls from the finder in the order the picker lists them: the ones that can take an event first, each kept in the finder's order. */
export function pickable(results: HallChoice[]): HallChoice[] {
  return [...results.filter((c) => c.venueAccountId), ...results.filter((c) => !c.venueAccountId)];
}

/** One request on the hall's list: the event's name and date, and when it was asked. */
export function requestLine(r: HallRequestItem, day: (ms: number) => string): { title: string; detail: string } {
  return { title: r.name.trim() || "An event", detail: `${r.date ? `${r.date}. ` : ""}Asked ${day(r.askedAt)}.` };
}

/** What the hall's owner or manager is told after answering. */
export function answeredWords(accept: boolean, name: string, hall: string): string {
  const what = name.trim() || "The event";
  return accept
    ? `${what} is at ${hall} now. Members see their member price on its sign-up page.`
    : `Turned down. ${what}'s director sees that ${hall} said no.`;
}

/** The calls the director's card makes, passed in by each app. */
export type HallCalls = {
  /** The event's hall and last request (the director key; no sign-in needed). */
  state(): Promise<Answer<HallView>>;
  /** The signed-in director asks a hall (its venue account id). */
  ask(venueId: string): Promise<Answer<{ status: "linked" | "waiting" | "already"; venueName: string }>>;
  /** The signed-in director takes a waiting request back. */
  withdraw(): Promise<Answer<{ status: "withdrawn" | "none" }>>;
  /** The signed-in director takes the event off its hall (PUT .../venue with venueId null and the key). */
  unlink(): Promise<Answer<unknown>>;
};

/** After a step: what to say and the view to show (read again from the server). */
export type StepResult = { said: string; failed: boolean; view: HallView | null };

async function after(calls: HallCalls, said: string, failed: boolean): Promise<StepResult> {
  const r = await calls.state();
  return { said, failed, view: r.ok ? r.data : null };
}

/** Asks the hall `choice`; refuses a hall with no venue account without calling. */
export async function askHall(calls: HallCalls, choice: HallChoice): Promise<StepResult> {
  if (!choice.venueAccountId) return { said: `${choice.name} ${NO_ACCOUNT_HALL.toLowerCase()}.`, failed: true, view: null };
  const r = await calls.ask(choice.venueAccountId);
  if (!r.ok) return after(calls, r.status === 403 ? NOT_DIRECTOR : r.message, true);
  return after(calls, askedWords(r.data.status, r.data.venueName || choice.name), false);
}

export async function withdrawHall(calls: HallCalls, hall: string): Promise<StepResult> {
  const r = await calls.withdraw();
  if (!r.ok) return after(calls, r.message, true);
  return after(calls, r.data.status === "withdrawn" ? `Took the request to ${hall} back.` : "There was no request waiting.", false);
}

export async function unlinkHall(calls: HallCalls, hall: string): Promise<StepResult> {
  const r = await calls.unlink();
  if (!r.ok) return after(calls, r.status === 403 ? NOT_DIRECTOR : r.message, true);
  return after(calls, `It's no longer at ${hall}. Its sign-up page shows the full entry.`, false);
}
