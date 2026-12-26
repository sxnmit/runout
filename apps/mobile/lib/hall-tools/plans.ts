// A venue account's memberships on the phone (/venues/manage/<venueId>/memberships): its plans
// (owners and managers add, edit, close and reopen them) and its members (anyone on the staff
// sees the list; owners and managers cancel one). The same routes and rules as the web's page
// (apps/events/components/memberships.tsx, packages/api/src/server/memberships.ts):
//   GET    /api/v1/venues                                     the caller's role here (first, so
//                                                             someone not on the staff is never sent further)
//   GET    /api/v1/memberships/venues/:id/plans?all=1          every plan, closed ones too (staff)
//   GET    /api/v1/memberships/venues/:id/members[?status=]    the members (staff)
//   POST   /api/v1/memberships/venues/:id/plans                a new plan (owner, manager)
//   PATCH  /api/v1/memberships/venues/:id/plans/:planId        name, price, discount; or { active: true } to reopen
//   DELETE /api/v1/memberships/venues/:id/plans/:planId        close to new members (current members keep it)
//   POST   /api/v1/memberships/venues/:id/members/:mid/cancel  stop at the paid period's end, or now when a
//                                                             failed renewal's period is over (owner, manager)
// Nothing here joins a plan, opens a checkout or charges anyone: there is no payment step on
// the phone (iPhone membership payment waits on Sunny's answer). A price change applies to new
// members only, as the server keeps each membership's own price.

import type { MyVenuesReply } from "@runout/api/contract";
import type { MemberRow } from "@runout/api/membership-client";
import { centsOf, planBodyOf, type PlanDraft } from "@runout/api/plan-form";
import { MEMBERSHIP_STATUSES, PLAN_REFUSALS, planRefusal, type MembershipStatus, type Plan, type PlanRefusal } from "@runout/domain/membership";
import type { VenueRole } from "@runout/domain/venue-access";
import type { ApiCall } from "../api.ts";
import { dayText, failedLoad, HALL_PATHS, NOT_STAFF_WORDS, OFF_WORDS, problemOf, type HallDeps, type Load, type Problem } from "./common.ts";

export type { MemberRow };

export type PlansView = { name: string; role: VenueRole; plans: Plan[]; members: MemberRow[] };

export type PlansAsk = { kind: "cancel-member"; membershipId: string };

export type PlansState = {
  load: Load<PlansView>;
  /** The member list's filter; "" is everyone. */
  filter: MembershipStatus | "";
  /** The plan open for editing, if any. */
  editing: string | null;
  busy: boolean;
  said: string | null;
  problem: Problem | null;
  ask: PlansAsk | null;
  refreshing: boolean;
  now: number;
};

export const PLANS_START: PlansState = { load: { kind: "loading" }, filter: "", editing: null, busy: false, said: null, problem: null, ask: null, refreshing: false, now: 0 };

export const MEMBER_STATUS_WORDS: Record<MembershipStatus, string> = {
  pending: "Waiting for payment",
  active: "Active",
  cancelling: "Ends at the end of the paid period",
  past_due: "Payment failed, Stripe is retrying",
  cancelled: "Ended",
};

export const FILTERS: readonly (MembershipStatus | "")[] = ["", ...MEMBERSHIP_STATUSES];
export const filterLabel = (f: MembershipStatus | "") => (f === "" ? "Everyone" : MEMBER_STATUS_WORDS[f]);

/** Owners and managers change plans and cancel members; plain staff only read (PLAN_MANAGERS on the server). */
export const managesPlans = (role: VenueRole) => role === "owner" || role === "manager";

/** Which field a plan refusal is about, for the form. */
const REFUSAL_FIELD: Record<PlanRefusal, string> = {
  noName: "name",
  nameTooLong: "name",
  badPrice: "priceCents",
  badInterval: "interval",
  badDiscount: "eventDiscountPct",
};

/** The plan form's boxes, by the field names the server and draftProblem use. */
export const PLAN_FIELDS: readonly string[] = ["name", "priceCents", "interval", "eventDiscountPct"];

export const PRICE_WORDS = "Type the price in dollars, like 25 or 25.50.";

/** What's wrong with a draft before anything is sent, or null. The server checks again. */
export function draftProblem(d: PlanDraft): Problem | null {
  if (centsOf(d.price) === null) return { message: PRICE_WORDS, field: "priceCents" };
  if (!/^\s*\d{1,3}\s*$/.test(d.discount)) return { message: PLAN_REFUSALS.badDiscount, field: "eventDiscountPct" };
  const refused = planRefusal(planBodyOf(d));
  return refused ? { message: PLAN_REFUSALS[refused], field: REFUSAL_FIELD[refused] } : null;
}

/** "Cancel at period end", or "End now" when a failed renewal's paid time is already over. */
export const cancelsNowRow = (m: MemberRow, now: number) => m.status === "past_due" && (m.periodEnd ?? 0) <= now;

/** Members who can be cancelled from here: running ones and failed renewals (as on the web). */
export const cancellable = (m: MemberRow) => m.status === "active" || m.status === "past_due";

export const memberLine = (m: MemberRow) => `${MEMBER_STATUS_WORDS[m.status]}${m.periodEnd !== null ? `, paid through ${dayText(m.periodEnd)}` : ""}`;

export function cancelWords(m: MemberRow, venueName: string, now: number) {
  const who = m.name ?? "This member";
  if (cancelsNowRow(m, now)) {
    return {
      title: `End ${m.name ?? "this member"}'s membership now?`,
      body: `The renewal payment failed and the paid time is over. It ends now: Stripe stops retrying the payment and nothing more is charged. They can join ${venueName} again later.`,
      confirm: "End membership",
      busy: "Ending",
      keep: "Keep it",
    };
  }
  const until = m.periodEnd !== null ? dayText(m.periodEnd) : "the end of the paid period";
  return {
    title: `Cancel ${m.name ?? "this member"}'s membership?`,
    body: `${who} stays a member until ${until}, so member prices still apply until then. After that it won't renew and nothing more is charged.`,
    confirm: "Cancel membership",
    busy: "Cancelling",
    keep: "Keep it",
  };
}

export type PlansDeps = HallDeps & { venueId: string };

export function createPlans(deps: PlansDeps, emit: (s: PlansState) => void, first: PlansState = PLANS_START) {
  let state: PlansState = deps.signInOn ? { ...first, now: deps.now() } : { ...first, load: { kind: "off", message: OFF_WORDS }, now: deps.now() };
  let reading = false;
  let gen = 0;
  const set = (patch: Partial<PlansState>) => {
    state = { ...state, ...patch };
    emit(state);
  };
  const view = () => (state.load.kind === "ready" ? state.load.data : null);

  async function load(pull = false): Promise<void> {
    if (!deps.signInOn) return emit(state);
    if (reading) return;
    reading = true;
    const g = gen;
    const filter = state.filter;
    if (pull) set({ refreshing: true });
    else if (state.load.kind !== "ready") set({ load: { kind: "loading" } });
    const done = (patch: Partial<PlansState>) => {
      reading = false;
      set({ refreshing: false, now: deps.now(), ...patch });
    };
    const mine = await deps.api.get<MyVenuesReply>(HALL_PATHS.accounts, { auth: "required" });
    if (g !== gen) return;
    if (!mine.ok) return done({ load: failedLoad(mine, state.load) });
    const here = mine.data.venues.find((v) => v.venueId === deps.venueId);
    // Not on this venue's staff: nothing more is asked for, and nothing shown.
    if (!here) return done({ load: { kind: "not-allowed", message: NOT_STAFF_WORDS }, ask: null, editing: null });
    const [plans, members] = await Promise.all([
      deps.api.get<{ plans: Plan[] }>(HALL_PATHS.allPlans(deps.venueId), { auth: "required" }),
      deps.api.get<{ members: MemberRow[] }>(HALL_PATHS.members(deps.venueId, filter || undefined), { auth: "required" }),
    ]);
    if (g !== gen) return;
    if (!members.ok) return done({ load: failedLoad(members, state.load) });
    if (!plans.ok) return done({ load: failedLoad(plans, state.load) });
    done({
      load: {
        kind: "ready",
        stale: null,
        data: { name: here.name, role: here.role, plans: Array.isArray(plans.data.plans) ? plans.data.plans : [], members: Array.isArray(members.data.members) ? members.data.members : [] },
      },
    });
    // The filter changed while this read ran: read again for the one now chosen.
    if (state.filter !== filter) await load(true);
  }

  async function step<T>(send: () => Promise<ApiCall<T>>, done: (data: T) => Partial<PlansState>): Promise<boolean> {
    if (state.busy) return false;
    const g = gen;
    set({ busy: true, said: null, problem: null });
    const reply = await send();
    if (g !== gen) return false;
    if (!reply.ok) {
      set({ busy: false, problem: problemOf(reply) });
      if (reply.code === "not-signed-in") set({ ask: null, editing: null, load: { kind: "signed-out" } });
      return false;
    }
    set({ busy: false, ...done(reply.data) });
    await load(true);
    return true;
  }

  const manager = () => {
    const v = view();
    return v && managesPlans(v.role) ? v : null;
  };

  /** Adds a plan (planId null) or saves an edit. The interval can't change once made (the server refuses it). */
  async function savePlan(draft: PlanDraft, planId: string | null): Promise<boolean> {
    const v = manager();
    if (!v || state.busy) return false;
    const bad = draftProblem(draft);
    if (bad) {
      set({ problem: bad, said: null });
      return false;
    }
    const body = planBodyOf(draft);
    if (planId === null) {
      return step(
        () => deps.api.post<{ plan: Plan }>(HALL_PATHS.plans(deps.venueId), body, { auth: "required" }),
        (d) => ({ said: `Added ${d.plan.name}.` }),
      );
    }
    if (!v.plans.some((p) => p.id === planId)) return false;
    return step(
      () => deps.api.patch<{ plan: Plan }>(HALL_PATHS.plan(deps.venueId, planId), { name: body.name, priceCents: body.priceCents, eventDiscountPct: body.eventDiscountPct }, { auth: "required" }),
      (d) => ({ said: `Saved ${d.plan.name}. A price change applies to new members only.`, editing: null }),
    );
  }

  async function closePlan(planId: string): Promise<boolean> {
    const p = manager()?.plans.find((x) => x.id === planId);
    if (!p || !p.active) return false;
    return step(
      () => deps.api.delete<{ plan: Plan }>(HALL_PATHS.plan(deps.venueId, planId), undefined, { auth: "required" }),
      () => ({ said: `${p.name} is closed to new members. Current members keep it to the end of their paid period.` }),
    );
  }

  async function reopenPlan(planId: string): Promise<boolean> {
    const p = manager()?.plans.find((x) => x.id === planId);
    if (!p || p.active) return false;
    return step(
      () => deps.api.patch<{ plan: Plan }>(HALL_PATHS.plan(deps.venueId, planId), { active: true }, { auth: "required" }),
      () => ({ said: `${p.name} is open to new members again.` }),
    );
  }

  function edit(planId: string | null) {
    if (state.busy || (planId !== null && !manager()?.plans.some((p) => p.id === planId))) return;
    set({ editing: planId, problem: null, said: null });
  }

  /** Opens the confirm sheet for cancelling a member. Sends nothing. */
  function askCancel(membershipId: string) {
    const m = manager()?.members.find((x) => x.membershipId === membershipId);
    if (state.busy || !m || !cancellable(m)) return;
    set({ ask: { kind: "cancel-member", membershipId }, problem: null, said: null, now: deps.now() });
  }

  function close() {
    if (!state.busy) set({ ask: null, problem: null });
  }

  async function confirm(): Promise<boolean> {
    const v = manager();
    const ask = state.ask;
    const m = ask ? v?.members.find((x) => x.membershipId === ask.membershipId) : null;
    if (!v || !ask || !m) return false;
    const now = deps.now();
    return step(
      () => deps.api.post<{ membership: { status: MembershipStatus } }>(HALL_PATHS.cancelMember(deps.venueId, m.membershipId), undefined, { auth: "required" }),
      (d) => ({
        ask: null,
        said:
          d?.membership?.status === "cancelled" || cancelsNowRow(m, now)
            ? `${m.name ?? "The member"}'s membership has ended. Stripe stops retrying the payment.`
            : `${m.name ?? "The member"}'s membership ends on ${m.periodEnd !== null ? dayText(m.periodEnd) : "the last day of the paid period"}.`,
      }),
    );
  }

  async function setFilter(filter: MembershipStatus | ""): Promise<void> {
    if (filter === state.filter) return;
    set({ filter });
    await load(true);
  }

  /** Someone signed in or out: drop the last person's members and plans before reading again. */
  async function reset(): Promise<void> {
    if (!deps.signInOn) return;
    gen += 1;
    reading = false;
    set({ ...PLANS_START, now: deps.now() });
    await load();
  }

  return { load, savePlan, closePlan, reopenPlan, edit, askCancel, close, confirm, setFilter, reset, state: () => state };
}

export type PlansController = ReturnType<typeof createPlans>;
