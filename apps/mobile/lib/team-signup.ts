// DMS8 a captain asks for a spot from a team event's shared link (contract:
// apps/mobile/tests/dms8-contract.md, part C): the web's TeamSignup, TeamSignupForm and SentBanner
// (apps/events/components/team-public.tsx, PR 80) on the phone's event screen. The rules are
// @runout/domain/team-signup's (teamSignupProblems, problemField); the server checks again.
// What the captain types is held by the form only: never kept on the phone or logged.
// Plain .ts with no React Native or Expo import, so Node runs it.

import { problemField, teamSignupProblems, type TakenTeam, type TeamSignupField, type TeamSignupInput, type TeamSignupProblem } from "@runout/domain/team-signup";
import { teamSl, toPublic, type PublicTeamEvent, type TeamEvent } from "@runout/domain/teams";
import type { TeamSignupInfo, TeamSignupReply, TeamSignupServer } from "./team-signup-server.ts";

/** The web's POLL_MS for the public team summary (apps/events/lib/use-team-signup.ts). */
export const TEAM_INFO_POLL_MS = 8000;

// The public copy's fields, as toPublic lists them (teams are rebuilt below).
const PUBLIC_FIELDS = [
  "v",
  "kind",
  "public",
  "id",
  "name",
  "date",
  "startTime",
  "venue",
  "format",
  "teamFee",
  "deposit",
  "maxTeams",
  "slCap",
  "teamSize",
  "prizes",
  "registerInfo",
  "cancelled",
  "updatedAt",
] as const;
const NUMBERS = ["teamSize", "slCap", "deposit", "maxTeams", "teamFee"] as const;

/** A public copy as it came, field by field, so nothing else it may carry reaches the page. */
function pickPublic(s: Record<string, unknown>): PublicTeamEvent {
  const out: Record<string, unknown> = {};
  for (const k of PUBLIC_FIELDS) if (k in s) out[k] = s[k];
  out.teams = (s.teams as unknown[]).flatMap((x) => {
    if (typeof x !== "object" || x === null) return [];
    const t = x as Record<string, unknown>;
    if (typeof t.id !== "string" || typeof t.name !== "string" || !Array.isArray(t.players)) return [];
    const players = t.players.flatMap((p) => {
      const q = p as Record<string, unknown> | null;
      return q && typeof q.name === "string" && typeof q.sl === "number" ? [{ name: q.name, sl: q.sl }] : [];
    });
    return [{ id: t.id, name: t.name, players, secured: t.secured === true }];
  });
  return out as PublicTeamEvent;
}

/**
 * The public team page from an event's stored copy: toPublic's fields only. A director's full copy
 * (with captains, contacts, notes and payments) is made public first. Null when it isn't a team event.
 */
export function readTeamPage(state: unknown): PublicTeamEvent | null {
  if (typeof state !== "object" || state === null) return null;
  const s = state as Record<string, unknown>;
  if (s.kind !== "team" || typeof s.id !== "string" || typeof s.name !== "string" || !Array.isArray(s.teams)) return null;
  // The numbers the form and its checks need.
  if (NUMBERS.some((k) => typeof s[k] !== "number" || !Number.isFinite(s[k]))) return null;
  if (s.public === true) return pickPublic(s);
  try {
    return toPublic(s as unknown as TeamEvent);
  } catch {
    // A director copy too broken to make public shows no page rather than a crash.
    return null;
  }
}

/** The web's words (apps/events/components/team-public.tsx). */
export const JOIN = {
  register: "Register your team",
  full: "Field is full",
  toRegister: "To register",
  joinWaiting: "Join the waiting list",
  send: "Send registration",
  sending: "Sending",
  cancel: "Cancel",
  contactNote: "Only the host sees the phone and email. Everyone else sees the team and player names.",
  closed: "Sign-ups have closed, so this can't be sent right now. What you typed stays here in case the host opens them again.",
  fullText: "New teams can join the waiting list.",
  fullClosedText: "New teams can still join the waiting list.",
} as const;

/** How to register, above the teams: the cancelled notice, the director's note, or the button. */
export type JoinBanner =
  | { kind: "cancelled" }
  | { kind: "closed"; label: string; text: string }
  | { kind: "open"; label: string; text: string; button: string };

/** The web's `left === 0`: the teams whose deposit is in fill the field. */
export const isFull = (page: PublicTeamEvent) => page.maxTeams - page.teams.filter((t) => t.secured).length <= 0;

/** `info` undefined until the database answers, null when the event never took sign-ups. */
export function joinBanner(page: PublicTeamEvent, info: TeamSignupInfo | null | undefined): JoinBanner {
  if (page.cancelled) return { kind: "cancelled" };
  const full = isFull(page);
  const howTo = page.registerInfo ? ` ${page.registerInfo}` : "";
  const deposit = `A $${page.deposit} deposit holds your team's spot.`;
  if (info?.open) {
    return { kind: "open", label: full ? JOIN.full : JOIN.register, text: (full ? JOIN.fullText : deposit) + howTo, button: full ? JOIN.joinWaiting : JOIN.register };
  }
  return { kind: "closed", label: full ? JOIN.full : JOIN.toRegister, text: (full ? JOIN.fullClosedText : deposit) + howTo };
}

/** "Waiting for the host (N)" and the team names asking, or null with none. */
export function waitingForHost(info: TeamSignupInfo | null | undefined): { heading: string; names: string[] } | null {
  const names = info?.requested ?? [];
  return names.length > 0 ? { heading: `Waiting for the host (${names.length})`, names } : null;
}

/** What the form holds as typed. */
export type TeamJoinDraft = {
  teamName: string;
  captainName: string;
  captainPhone: string;
  email: string;
  players: { name: string; sl: string }[];
};

/** An empty form with one row per player (the event's team size). */
export function blankJoin(page: PublicTeamEvent): TeamJoinDraft {
  return { teamName: "", captainName: "", captainPhone: "", email: "", players: Array.from({ length: page.teamSize }, () => ({ name: "", sl: "" })) };
}

/** The web's toInput: an empty SL is NaN. */
export function joinInput(draft: TeamJoinDraft): TeamSignupInput {
  return {
    teamName: draft.teamName,
    captainName: draft.captainName,
    captainPhone: draft.captainPhone,
    email: draft.email,
    players: draft.players.map((p) => ({ name: p.name, sl: p.sl === "" ? NaN : Number(p.sl) })),
  };
}

/** What an SL box keeps of what was typed: digits only, one at most. */
export function slDigit(typed: string): string {
  return typed.replace(/[^0-9]/g, "").slice(0, 1);
}

export type JoinForm = {
  /** JOIN.register, or JOIN.joinWaiting when the field is full. */
  heading: string;
  /** "All N players with their skill level (SL), the captain too if they play. Combined SL can be up to C." */
  playersNote: string;
  /** "7 / 16". */
  total: string;
  overCap: boolean;
  /** JOIN.sending, JOIN.joinWaiting (full) or JOIN.send. */
  submitLabel: string;
  submitDisabled: boolean;
  /** JOIN.closed while sign-ups are closed. */
  closedNote: string | null;
  /**
   * The first problem, "(and N more above)" when there are more; null when the closed note already
   * says it, or when the only problem is the combined skill level, whose line sits right above (QA minor 4).
   */
  summary: string | null;
};

/** A problem as the form shows it: a whole sentence, with its full stop (the domain's words have none). */
export function sentence(message: string): string {
  const m = message.trim();
  return /[.!?)]$/.test(m) ? m : `${m}.`;
}

export function joinForm(page: PublicTeamEvent, draft: TeamJoinDraft, problems: TeamSignupProblem[], closed: boolean, sending: boolean): JoinForm {
  const full = isFull(page);
  const total = teamSl(joinInput(draft));
  const first = problems[0];
  // The closed notice already says this once the page knows sign-ups closed.
  const repeatsAbove = problems.length === 1 && first?.field === "slTotal";
  const summary =
    first && !(closed && first.message === JOIN.closed) && !repeatsAbove
      ? problems.length > 1
        ? `${first.message} (and ${problems.length - 1} more above)`
        : sentence(first.message)
      : null;
  return {
    heading: full ? JOIN.joinWaiting : JOIN.register,
    playersNote: `All ${page.teamSize} players with their skill level (SL), the captain too if they play. Combined SL can be up to ${page.slCap}.`,
    total: `${total} / ${page.slCap}`,
    overCap: total > page.slCap,
    submitLabel: sending ? JOIN.sending : full ? JOIN.joinWaiting : JOIN.send,
    submitDisabled: sending || closed,
    closedNote: closed ? JOIN.closed : null,
    summary,
  };
}

/** The problems a send found, with the form as it was sent. */
export type ShownProblems = { problems: TeamSignupProblem[]; sent: TeamJoinDraft };

/** What the form holds for one field, to tell whether the captain has changed it since the send. */
function fieldValue(draft: TeamJoinDraft, field: TeamSignupField): string {
  if (field === "slTotal") return draft.players.map((p) => p.sl).join(",");
  const player = /^player-(\d+)-(name|sl)$/.exec(field);
  if (player) {
    const row = draft.players[Number(player[1]) - 1];
    return row ? (player[2] === "sl" ? row.sl : row.name) : "";
  }
  return draft[field as "teamName" | "captainName" | "captainPhone" | "email"] ?? "";
}

/**
 * The problems to show as the captain fixes them (QA minor 5), so a fixed problem doesn't stay on
 * screen until the next Send. Each problem a send found is checked again on the form as it is now,
 * with the domain's own rules: one that still holds shows in its new words ("is 17", not "is 18"),
 * one that no longer holds goes, and nothing new is added while typing. A problem only the server
 * found stays until its field is changed; one about the whole request (closed, the event's limit)
 * stays until the next Send.
 */
export function liveProblems(page: PublicTeamEvent, shown: ShownProblems | null, draft: TeamJoinDraft): TeamSignupProblem[] {
  if (!shown) return [];
  const taken: TakenTeam[] = page.teams.map((t) => ({ name: t.name, players: t.players }));
  const now = teamSignupProblems(joinInput(draft), page, taken);
  const before = teamSignupProblems(joinInput(shown.sent), page, taken);
  return shown.problems.flatMap((p) => {
    if (p.field === null) return [p];
    const field = p.field;
    const fresh = now.find((x) => x.field === field);
    if (fresh) return [fresh];
    const foundHere = before.some((x) => x.field === field);
    return !foundHere && fieldValue(draft, field) === fieldValue(shown.sent, field) ? [p] : [];
  });
}

export type JoinResult =
  | { kind: "sent"; reply: TeamSignupReply; team: string }
  | { kind: "problems"; problems: TeamSignupProblem[]; closed: boolean }
  | { kind: "closed" }
  | { kind: "busy" };

/**
 * Sends one team's request: checked first with teamSignupProblems against the board's teams
 * (nothing sent when it finds a problem), one at a time, never while sign-ups are shown closed.
 */
export function createTeamJoin(deps: { id: string; server: Pick<TeamSignupServer, "register"> }): {
  send(page: PublicTeamEvent, draft: TeamJoinDraft, closed: boolean): Promise<JoinResult>;
} {
  const { id, server } = deps;
  // A second tap while the first is still in flight must not send twice.
  let inFlight = false;
  return {
    async send(page, draft, closed) {
      if (inFlight) return { kind: "busy" };
      if (closed) return { kind: "closed" };
      const input = joinInput(draft);
      // The teams on the board. Requests waiting for the host are left to the server, which first
      // checks whether this phone has already asked.
      const taken: TakenTeam[] = page.teams.map((t) => ({ name: t.name, players: t.players }));
      const found = teamSignupProblems(input, page, taken);
      if (found.length > 0) return { kind: "problems", problems: found, closed: false };
      inFlight = true;
      try {
        const answer = await server.register(id, input);
        if (answer.ok) return { kind: "sent", reply: answer.value, team: input.teamName.trim() };
        if (/^Sign-ups are closed/.test(answer.message)) return { kind: "problems", problems: [{ field: null, message: JOIN.closed }], closed: true };
        return { kind: "problems", problems: [{ field: problemField(answer.message, input), message: answer.message }], closed: false };
      } finally {
        inFlight = false;
      }
    },
  };
}

/** The web's SentBanner: "Registration sent", "You're on the waiting list" or "Already registered". */
export function sentBanner(page: PublicTeamEvent, sent: { reply: TeamSignupReply; team: string }): { label: string; text: string } {
  switch (sent.reply.status) {
    case "listed":
      return { label: "Already registered", text: "This phone number has already registered a team for this event. Ask the host if you're not sure about your spot." };
    case "waitlisted":
      return { label: "You're on the waiting list", text: `The field is full, so ${sent.team} is on the waiting list. The host will contact you if a spot opens up.` };
    default:
      return {
        label: "Registration sent",
        text: `${sent.team} is pending until the host confirms it and the $${page.deposit} deposit is paid. The host will contact you to arrange it. Nothing is paid here.`,
      };
  }
}
