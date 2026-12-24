// Team events: registration, deposits and the budget. Pure functions, no I/O.
// Match play for team formats (Toledo and friends) will build on these types.

import { uid, type Rng } from "./engine.ts";
import { refuseIfCancelled, type Cancelled } from "./lifecycle.ts";

type TeamPlayer = { name: string; sl: number };

export type Team = {
  id: string;
  name: string;
  players: TeamPlayer[];
  /** Private: never published to the public page. */
  captain: string;
  contact: string;
  notes: string;
  paid: number;
  withdrawn: boolean;
  createdAt: number;
};

export type TeamEvent = {
  v: 1;
  kind: "team";
  id: string;
  name: string;
  date: string;
  startTime: string;
  venue: string;
  format: string;
  teamFee: number;
  deposit: number;
  maxTeams: number;
  slCap: number;
  teamSize: number;
  prizes: number[];
  /** Shown on the public page: how to register. */
  registerInfo: string;
  /** Private: costs other than prizes (table time, door prizes, raffles). */
  otherCosts: number;
  /** Set while the director has called the event off. Public. */
  cancelled?: Cancelled;
  teams: Team[];
  updatedAt: number;
};

/** The words for a team event date typed in another shape, as the phone's lives create form says it. */
export const DATE_SHAPE = "Enter the date like 2026-12-23.";
/** The words for a date that reads as YYYY-MM-DD but isn't a real day (2026-02-30, 2026-13-01). */
export const NO_SUCH_DATE = "That date isn't on the calendar.";

/**
 * Why a team event's date can't be kept, or null when it can: no date ("" or missing) or a real
 * calendar day written YYYY-MM-DD, as the web's date picker writes it. The phone's fields and the
 * server's save check both ask this, so 2026-02-30 never reaches the sign-up page.
 */
export function teamDateProblem(date: unknown): string | null {
  if (date === undefined || date === "") return null;
  if (typeof date !== "string") return DATE_SHAPE;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return DATE_SHAPE;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const day = new Date(Date.UTC(y, mo - 1, d));
  if (day.getUTCFullYear() !== y || day.getUTCMonth() !== mo - 1 || day.getUTCDate() !== d) return NO_SUCH_DATE;
  return null;
}

export type TeamInput = {
  name: string;
  captain?: string;
  contact?: string;
  notes?: string;
  players: TeamPlayer[];
};

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const touch = (e: TeamEvent): TeamEvent => {
  e.updatedAt = Date.now();
  return e;
};
const int = (n: number, min: number, fallback: number) => {
  const r = Math.round(Number(n));
  return Number.isFinite(r) ? Math.max(min, r) : fallback;
};

export function createTeamEvent(init: Partial<Omit<TeamEvent, "v" | "kind" | "id" | "teams" | "updatedAt">> = {}, rng: Rng = Math.random): TeamEvent {
  return {
    v: 1,
    kind: "team",
    id: uid(8, rng),
    name: init.name?.trim() || "Team tournament",
    date: init.date ?? "",
    startTime: init.startTime ?? "",
    venue: init.venue ?? "",
    format: init.format ?? "",
    teamFee: init.teamFee ?? 180,
    deposit: init.deposit ?? 100,
    maxTeams: init.maxTeams ?? 24,
    slCap: init.slCap ?? 16,
    teamSize: init.teamSize ?? 3,
    prizes: init.prizes ?? [1500, 700, 300],
    registerInfo: init.registerInfo ?? "",
    otherCosts: init.otherCosts ?? 0,
    teams: [],
    updatedAt: Date.now(),
  };
}

export const teamSl = (t: Pick<Team, "players">) => t.players.reduce((s, p) => s + (Number(p.sl) || 0), 0);

/** A spot is held once the deposit is in, as the poster says. */
const isSecured = (e: TeamEvent, t: Team) => !t.withdrawn && t.paid >= Math.min(e.deposit, e.teamFee);
export const securedTeams = (e: TeamEvent) => e.teams.filter((t) => isSecured(e, t));
const pendingTeams = (e: TeamEvent) => e.teams.filter((t) => !t.withdrawn && !isSecured(e, t));

export type TeamStatus = "paid" | "deposit" | "pending" | "withdrawn";
export function teamStatus(e: TeamEvent, t: Team): TeamStatus {
  if (t.withdrawn) return "withdrawn";
  if (t.paid >= e.teamFee) return "paid";
  return isSecured(e, t) ? "deposit" : "pending";
}

/** Returns a list of problems. Empty means the team is valid. */
export function validateTeam(e: TeamEvent, input: TeamInput, ignoreId?: string): string[] {
  const errors: string[] = [];
  const name = input.name.trim();
  if (!name) errors.push("Team needs a name");
  if (e.teams.some((t) => t.id !== ignoreId && !t.withdrawn && t.name.trim().toLowerCase() === name.toLowerCase())) {
    errors.push("Another team already has that name");
  }
  if (input.players.length !== e.teamSize) errors.push(`A team needs exactly ${e.teamSize} players`);
  input.players.forEach((p, i) => {
    if (!p.name.trim()) errors.push(`Player ${i + 1} needs a name`);
    if (!Number.isInteger(p.sl) || p.sl < 1 || p.sl > 9) errors.push(`Player ${i + 1} needs a skill level from 1 to 9`);
  });
  const total = teamSl(input);
  if (total > e.slCap) errors.push(`Combined skill level is ${total}. The cap is ${e.slCap}`);
  // The same person on two teams is almost always a typo or a rules problem.
  const taken = new Map<string, string>();
  for (const t of e.teams) {
    if (t.id === ignoreId || t.withdrawn) continue;
    for (const p of t.players) taken.set(p.name.trim().toLowerCase(), t.name);
  }
  const seen = new Set<string>();
  for (const p of input.players) {
    const key = p.name.trim().toLowerCase();
    if (!key) continue;
    if (seen.has(key)) errors.push(`${p.name.trim()} is listed twice`);
    seen.add(key);
    if (taken.has(key)) errors.push(`${p.name.trim()} is already on ${taken.get(key)}`);
  }
  return errors;
}

function cleanPlayers(players: TeamPlayer[]): TeamPlayer[] {
  return players.map((p) => ({ name: p.name.trim(), sl: p.sl }));
}

export function addTeam(e0: TeamEvent, input: TeamInput, paid = 0, rng: Rng = Math.random): TeamEvent {
  refuseIfCancelled(e0);
  const errors = validateTeam(e0, input);
  if (errors.length) throw new Error(errors[0]);
  const e = clone(e0);
  const team: Team = {
    id: uid(6, rng),
    name: input.name.trim(),
    players: cleanPlayers(input.players),
    captain: input.captain?.trim() ?? "",
    contact: input.contact?.trim() ?? "",
    notes: input.notes?.trim() ?? "",
    paid: 0,
    withdrawn: false,
    createdAt: Date.now(),
  };
  e.teams.push(team);
  return paid > 0 ? recordPayment(e, team.id, paid) : touch(e);
}

export function updateTeam(e0: TeamEvent, id: string, input: TeamInput): TeamEvent {
  const errors = validateTeam(e0, input, id);
  if (errors.length) throw new Error(errors[0]);
  const e = clone(e0);
  const t = e.teams.find((x) => x.id === id);
  if (!t) throw new Error("No such team");
  t.name = input.name.trim();
  t.players = cleanPlayers(input.players);
  t.captain = input.captain?.trim() ?? "";
  t.contact = input.contact?.trim() ?? "";
  t.notes = input.notes?.trim() ?? "";
  return touch(e);
}

/** Adds (or with a negative amount, reverses) a payment. Refuses to overfill the event. */
export function recordPayment(e0: TeamEvent, id: string, amount: number): TeamEvent {
  const e = clone(e0);
  const t = e.teams.find((x) => x.id === id);
  if (!t) throw new Error("No such team");
  if (t.withdrawn) throw new Error("This team has withdrawn");
  const wasSecured = isSecured(e, t);
  const next = t.paid + Math.round(amount);
  if (next < 0) throw new Error("That would take the team below $0");
  if (next > e.teamFee) throw new Error(`That is more than the $${e.teamFee} team fee`);
  t.paid = next;
  if (!wasSecured && isSecured(e, t) && securedTeams(e).length > e.maxTeams) {
    throw new Error(`All ${e.maxTeams} spots are taken`);
  }
  return touch(e);
}

export function setWithdrawn(e0: TeamEvent, id: string, withdrawn: boolean): TeamEvent {
  const e = clone(e0);
  const t = e.teams.find((x) => x.id === id);
  if (!t) throw new Error("No such team");
  if (!withdrawn) {
    const back = { name: t.name, players: t.players };
    const errors = validateTeam(e, back, id);
    if (errors.length) throw new Error(errors[0]);
    t.withdrawn = false;
    if (isSecured(e, t) && securedTeams(e).length > e.maxTeams) throw new Error(`All ${e.maxTeams} spots are taken`);
  } else {
    t.withdrawn = true;
  }
  return touch(e);
}

export function removeTeam(e0: TeamEvent, id: string): TeamEvent {
  const e = clone(e0);
  const t = e.teams.find((x) => x.id === id);
  if (t && t.paid > 0) throw new Error("This team has paid money. Withdraw them instead so the record stays");
  e.teams = e.teams.filter((x) => x.id !== id);
  return touch(e);
}

export function updateEvent(e0: TeamEvent, patch: Partial<Omit<TeamEvent, "v" | "kind" | "id" | "teams" | "updatedAt" | "cancelled">>): TeamEvent {
  const e = { ...clone(e0), ...patch };
  e.name = e.name.trim() || e0.name;
  e.teamFee = int(e.teamFee, 0, e0.teamFee);
  e.deposit = Math.min(e.teamFee, int(e.deposit, 0, e0.deposit));
  e.maxTeams = int(e.maxTeams, 2, e0.maxTeams);
  e.slCap = int(e.slCap, 1, e0.slCap);
  e.otherCosts = int(e.otherCosts, 0, e0.otherCosts);
  // A prize that is not a number keeps what it was, like every other amount here, rather than becoming $0.
  e.prizes = e.prizes.map((p, i) => int(p, 0, e0.prizes[i] ?? 0));
  // A lower cap or deposit must not quietly leave more teams in than there are spots.
  const secured = securedTeams(e).length;
  if (secured > e.maxTeams) {
    throw new Error(`That would leave ${secured} teams holding ${e.maxTeams} spots`);
  }
  return touch(e);
}

export type Money = {
  secured: number;
  pending: number;
  spotsLeft: number;
  collected: number;
  /** Still owed by teams that hold a spot. */
  outstanding: number;
  /** What the current secured teams bring in once they pay in full. */
  committed: number;
  prizeTotal: number;
  costs: number;
  /** committed minus prizes and other costs. */
  margin: number;
  breakEvenTeams: number;
  owing: { team: Team; owes: number }[];
  /** Money held from teams that later withdrew. */
  heldFromWithdrawn: number;
};

export function money(e: TeamEvent): Money {
  const secured = securedTeams(e);
  const live = e.teams.filter((t) => !t.withdrawn);
  const prizeTotal = e.prizes.reduce((s, p) => s + p, 0);
  const costs = prizeTotal + e.otherCosts;
  const committed = secured.length * e.teamFee;
  return {
    secured: secured.length,
    pending: pendingTeams(e).length,
    spotsLeft: Math.max(0, e.maxTeams - secured.length),
    collected: live.reduce((s, t) => s + t.paid, 0),
    outstanding: secured.reduce((s, t) => s + (e.teamFee - t.paid), 0),
    committed,
    prizeTotal,
    costs,
    margin: committed - costs,
    breakEvenTeams: e.teamFee > 0 ? Math.ceil(costs / e.teamFee) : 0,
    owing: live
      .map((team) => ({ team, owes: e.teamFee - team.paid }))
      .filter((x) => x.owes > 0)
      .sort((a, b) => b.owes - a.owes),
    heldFromWithdrawn: e.teams.filter((t) => t.withdrawn).reduce((s, t) => s + t.paid, 0),
  };
}

type PublicTeam = { id: string; name: string; players: TeamPlayer[]; secured: boolean };
export type PublicTeamEvent = Omit<TeamEvent, "teams" | "otherCosts"> & { public: true; teams: PublicTeam[] };

/** What the public page gets: no contacts, notes, payments or budget. */
export function toPublic(e: TeamEvent): PublicTeamEvent {
  // Listed field by field so a new private field can never leak by default.
  return {
    v: 1,
    kind: "team",
    public: true,
    id: e.id,
    name: e.name,
    date: e.date,
    startTime: e.startTime,
    venue: e.venue,
    format: e.format,
    teamFee: e.teamFee,
    deposit: e.deposit,
    maxTeams: e.maxTeams,
    slCap: e.slCap,
    teamSize: e.teamSize,
    prizes: e.prizes,
    registerInfo: e.registerInfo,
    ...(e.cancelled ? { cancelled: { at: e.cancelled.at, reason: e.cancelled.reason } } : {}),
    updatedAt: e.updatedAt,
    teams: e.teams
      .filter((t) => !t.withdrawn)
      .map((t) => ({ id: t.id, name: t.name, players: t.players.map((p) => ({ name: p.name, sl: p.sl })), secured: isSecured(e, t) })),
  };
}
