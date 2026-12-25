// Stand-ins for the DMS3 tests (tests/dms3-*.test.ts). Not a test file itself.
// The fake sign-up server decides with the real rules from @runout/domain/signup
// (decideSignup for a player's sign-up, toPromote for who comes off the waiting list,
// isCap and settingsRefusal for the settings), so line order, promotion and cap edge cases
// answer as the routes in packages/api/src/server/signup-admin.ts do.

import type { ServerSignupChange, ServerSignupList } from "@runout/api/client";
import type { SignupAdminReply, SignupSummary } from "@runout/api/contract";
import {
  CAP_MESSAGE,
  checkSignupDetails,
  cleanSignupDetails,
  decideSignup,
  problemsMessage,
  isCap,
  NO_SUCH_SIGNUP,
  phoneKey,
  refusalMessage,
  settingsRefusal,
  toPromote,
  type Registration,
  type RegistrationStatus,
} from "@runout/domain/signup";
import type { SignupServer } from "../lib/director/signup-server.ts";
import { WRONG_KEY } from "./dms1-fakes.ts";

export { WRONG_KEY };

/** A person signing up. Every field is distinctive, so a search of logs or storage finds it. */
export type Person = { name: string; phone: string; email: string | null; fargoId: string | null; fargoRating: number | null; skill: number | null };

let people = 0;
/** A made-up player with contact details nobody else has. */
export function person(name: string, rating: number | null = 520): Person {
  const n = ++people;
  const digits = String(4000 + n).padStart(4, "0");
  return { name, phone: `(289) 31${digits.slice(0, 1)}-${digits}`, email: `dms3.player.${n}@example.test`, fargoId: `F${70000 + n}`, fargoRating: rating, skill: 5 };
}

/** Everything private about these people, to search a string for. */
export const privateBits = (ps: Person[]) => ps.flatMap((p) => [p.phone, p.email, p.fargoId].filter((x): x is string => typeof x === "string"));

type Ev = {
  key: string;
  settings: { open: boolean; cap: number | null } | null;
  regs: Registration[];
  status: string;
  kind?: "team";
  name: string;
  date: string;
};

export type SignupCall = {
  kind: "list" | "settings" | "status" | "details";
  id: string;
  key: string;
  registrationId?: string;
  status?: RegistrationStatus;
  open?: boolean;
  cap?: number | null;
  details?: { name: string; phone: string; email: string };
  answer?: string;
};

const byLine = (a: Registration, b: Registration) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x));

/**
 * The director's sign-up routes, and the public sign-up for the same events.
 * `mode` "down": nothing reaches the server. `loseNextReply`: the next change is made but
 * answers { status: "error" }. `holdLists()`: list reads wait until released, then answer
 * the list as it was when they were asked (a slow read on venue wifi).
 */
export function fakeSignupServer() {
  const events = new Map<string, Ev>();
  const calls: SignupCall[] = [];
  let clock = 1_766_500_000_000;
  let regs = 0;
  let inFlightLists = 0;
  const state = { mode: "up" as "up" | "down", loseNextReply: false, maxListsAtOnce: 0 };
  let gate: Promise<void> | null = null;

  const promote = (ev: Ev) => {
    if (!ev.settings) return;
    const confirmed = ev.regs.filter((r) => r.status === "confirmed").length;
    const waiting = ev.regs.filter((r) => r.status === "waitlisted").map((r) => ({ id: r.id, at: r.at * 1000 }));
    for (const id of toPromote(ev.settings.cap, confirmed, waiting)) {
      const r = ev.regs.find((x) => x.id === id);
      if (r) r.status = "confirmed";
    }
  };
  const reply = (ev: Ev): SignupAdminReply => ({ open: ev.settings?.open ?? false, cap: ev.settings?.cap ?? null, registrations: copy([...ev.regs].sort(byLine)) });
  const summary = (ev: Ev): SignupSummary => ({
    open: ev.settings?.open ?? false,
    cap: ev.settings?.cap ?? null,
    name: ev.name,
    date: ev.date,
    entryFee: 20,
    started: ev.status !== "setup",
    confirmed: [...ev.regs].sort(byLine).filter((r) => r.status === "confirmed").map((r) => r.name),
    waitlisted: ev.regs.filter((r) => r.status === "waitlisted").length,
  });
  const refusedKey = { status: "refused" as const, code: "wrong-key", message: WRONG_KEY };
  const lose = <T>(a: ServerSignupChange<T>): ServerSignupChange<T> => {
    if (state.loseNextReply) {
      state.loseNextReply = false;
      return { status: "error" };
    }
    return a;
  };

  const server: SignupServer = {
    async list(r): Promise<ServerSignupList> {
      const call: SignupCall = { kind: "list", id: r.id, key: r.key };
      calls.push(call);
      inFlightLists++;
      state.maxListsAtOnce = Math.max(state.maxListsAtOnce, inFlightLists);
      try {
        await new Promise((done) => setImmediate(done));
        if (state.mode === "down") return { status: "error" };
        const ev = events.get(r.id);
        if (!ev || ev.key !== r.key) return refusedKey;
        const asked = reply(ev);
        if (gate) await gate;
        return { status: "list", list: asked };
      } finally {
        inFlightLists--;
      }
    },
    async settings(r) {
      calls.push({ kind: "settings", id: r.id, key: r.key, open: r.open, cap: r.cap });
      await new Promise((done) => setImmediate(done));
      if (state.mode === "down") return { status: "error" };
      const ev = events.get(r.id);
      if (!ev || ev.key !== r.key) return refusedKey;
      if (!isCap(r.cap)) return { status: "refused", code: "invalid", message: CAP_MESSAGE };
      const refusal = settingsRefusal(ev.kind);
      if (refusal) return { status: "refused", code: "refused", message: refusal };
      ev.settings = { open: r.open, cap: r.cap };
      promote(ev);
      return lose({ status: "changed", value: summary(ev) });
    },
    async status(r) {
      calls.push({ kind: "status", id: r.id, key: r.key, registrationId: r.registrationId, status: r.status });
      await new Promise((done) => setImmediate(done));
      if (state.mode === "down") return { status: "error" };
      const ev = events.get(r.id);
      if (!ev || ev.key !== r.key) return refusedKey;
      const reg = ev.regs.find((x) => x.id === r.registrationId);
      if (!reg) return { status: "refused", code: "not-found", message: NO_SUCH_SIGNUP };
      reg.status = r.status;
      if (r.status !== "withdrawn") reg.cancelledAt = null;
      promote(ev);
      return lose({ status: "changed", value: null });
    },
    // As packages/api/src/server/signup-admin.ts's editSignupDetails and 0230's server_signup_edit.
    async details(r) {
      calls.push({ kind: "details", id: r.id, key: r.key, registrationId: r.registrationId, details: { name: r.name, phone: r.phone, email: r.email } });
      await new Promise((done) => setImmediate(done));
      if (state.mode === "down") return { status: "error" };
      const ev = events.get(r.id);
      if (!ev || ev.key !== r.key) return refusedKey;
      const reg = ev.regs.find((x) => x.id === r.registrationId);
      if (!reg) return { status: "refused", code: "not-found", message: NO_SUCH_SIGNUP };
      const problems = checkSignupDetails(r);
      if (problems.length > 0) return { status: "refused", code: "invalid", message: problemsMessage(problems) };
      const clean = cleanSignupDetails(r);
      if (ev.regs.some((x) => x.id !== reg.id && phoneKey(x.phone) === clean.phoneKey)) {
        return { status: "refused", code: "refused", message: "Another sign-up for this event already has that phone number." };
      }
      const fields = (["name", "phone", "email"] as const).filter((f) => (reg[f] ?? null) !== clean[f]);
      // Only the sign-up's own fields change; a phone another event's sign-up has is only noted.
      const phoneOnAnotherRecord =
        fields.includes("phone") && [...events.values()].some((other) => other !== ev && other.regs.some((x) => phoneKey(x.phone) === clean.phoneKey));
      Object.assign(reg, { name: clean.name, phone: clean.phone, email: clean.email });
      return lose({ status: "changed", value: { fields, phoneOnAnotherRecord } });
    },
  };

  return {
    server,
    state,
    calls,
    lists: () => calls.filter((c) => c.kind === "list"),
    changes: () => calls.filter((c) => c.kind !== "list"),
    /** An event the server holds, with its sign-up settings (null: never took sign-ups). */
    seed(id: string, key: string, settings: { open: boolean; cap: number | null } | null, opts: { status?: string; kind?: "team" } = {}) {
      events.set(id, { key, settings, regs: [], status: opts.status ?? "setup", kind: opts.kind, name: "Thursday Lives", date: "2026-12-24" });
    },
    /** A player signs up on the public page, decided by decideSignup. Answers the decision's kind, or the refusal's words. */
    signUp(id: string, p: Person): { kind: "join"; registration: Registration } | { kind: "listed" } | { kind: "refused"; message: string } {
      const ev = events.get(id);
      if (!ev) return { kind: "refused", message: "no such event" };
      clock += 1000;
      const existing = ev.regs.find((r) => phoneKey(r.phone) === phoneKey(p.phone)) ?? null;
      const decision = decideSignup({
        settings: ev.settings,
        status: ev.status,
        rows: ev.regs.length,
        confirmed: ev.regs.filter((r) => r.status === "confirmed").length,
        existing: existing && { status: existing.status },
      });
      if (decision.kind === "refused") return { kind: "refused", message: refusalMessage(decision.refusal) };
      if (decision.kind === "listed") return { kind: "listed" };
      if (existing) {
        // A returning player goes to the back of the line.
        Object.assign(existing, { ...p, status: decision.status, at: clock, cancelledAt: null });
        return { kind: "join", registration: copy(existing) };
      }
      const n = ++regs;
      const r: Registration = {
        id: `5e300000-0000-4000-8000-${String(n).padStart(12, "0")}`,
        playerId: `5e310000-0000-4000-8000-${String(n).padStart(12, "0")}`,
        ...p,
        status: decision.status,
        at: clock,
        cancelledAt: null,
      };
      ev.regs.push(r);
      return { kind: "join", registration: copy(r) };
    },
    /** The player cancels their own sign-up (their private link). */
    playerCancels(id: string, registrationId: string) {
      const ev = events.get(id);
      const r = ev?.regs.find((x) => x.id === registrationId);
      if (!ev || !r) throw new Error("no such sign-up");
      clock += 1000;
      r.status = "withdrawn";
      r.cancelledAt = clock;
      promote(ev);
    },
    regs: (id: string) => copy([...(events.get(id)?.regs ?? [])].sort(byLine)),
    settingsOf: (id: string) => events.get(id)?.settings ?? null,
    /** List reads wait until the answer is called. */
    holdLists() {
      let release!: () => void;
      gate = new Promise<void>((done) => (release = done));
      return () => {
        gate = null;
        release();
      };
    },
  };
}

/** Lets every queued promise and setImmediate run. */
export async function settle(rounds = 20) {
  for (let i = 0; i < rounds; i++) await new Promise((done) => setImmediate(done));
}
