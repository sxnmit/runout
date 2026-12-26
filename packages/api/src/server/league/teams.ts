// Team and roster routes (docs/specs/leagues.md, L3). Until Accounts lands
// (D-B05): a captain manages a team with its captain code, a player joins with
// the team's join code and leaves with their own leave code. Each is shown
// once and stored as a SHA-256. The operator key works wherever a captain
// code does. Lock order, as in every league route: league, season, team.

import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  addTeamRefusal,
  captainLeaveRefusal,
  cleanName as cleanLeagueName,
  joinRefusal,
  leaveOutcome,
  withdrawOutcome,
  LIMITS,
} from "@runout/domain/league";
import { cleanName, hasHiddenCharacters, HIDDEN_CHARACTER_MESSAGE, isEmail, isPhone, MAX_NAME_LENGTH, phoneKey, trimPhone } from "@runout/domain/signup";
import type { DirectorKey } from "@runout/domain/access";
import type { LeagueTx, SeasonRow } from "@runout/db/league";
import {
  activeRoster,
  activeTeamOf,
  addToRoster,
  deleteTeam,
  findTeamByJoinCode,
  insertTeam,
  lockTeam,
  newCaptainCode,
  playerFor,
  removeFromRoster,
  setJoinCode,
  setRole,
  updateTeam,
  withdrawTeam,
  type LockedTeam,
  type RosterRow,
} from "@runout/db/league/teams";
import { laterTeams } from "@runout/db/league/carry";
import { refuse } from "../http.ts";
import { hashKey } from "../save-event.ts";
import type { LeagueContext, LeagueRoute } from "./handle.ts";
import { WrongCode } from "./wrong-code.ts";

const S = "/api/v1/leagues/:leagueId/seasons/:seasonId";
const T = `${S}/teams/:teamId`;

const Person = z.object({ name: z.string().max(200), phone: z.string().max(40), email: z.string().max(200).optional() }).strict();
const NewTeam = z.object({ name: z.string().max(200), divisionId: z.string().uuid(), captain: Person }).strict();
const TeamPatch = z.object({ name: z.string().max(200).optional(), divisionId: z.string().uuid().optional() }).strict().refine((p) => Object.keys(p).length > 0);
const JoinBody = Person.extend({ code: z.string().min(8).max(64) }).strict();
const RoleBody = z.object({ role: z.enum(["captain", "player"]) }).strict();

const notFound = (): never => refuse({ code: "not-found" });
const refused = (message: string, path?: string): never => refuse({ code: "refused", message, fields: path ? [{ path, message }] : [] });

/** A code shared by link: 12 URL-safe characters (72 bits). */
const joinCode = () => randomBytes(9).toString("base64url");
/** A private code used as a bearer key: the same shape as an event's director key. */
const privateCode = () => randomUUID() as DirectorKey;

/**
 * A new captain code for the team (decision 0048 D-N03): only its hash is stored, the raw code
 * goes back once to the caller's reply and is never logged, audited or kept. The old code, its
 * device keys and any account claim stop at once (0232's trigger on captain_code_hash).
 */
async function rotateCaptainCode(tx: LeagueTx, teamId: string): Promise<string> {
  const code = privateCode();
  await newCaptainCode(tx, teamId, hashKey(code));
  return code;
}

function person(p: z.infer<typeof Person>): { name: string; phone: string; phoneKey: string; email: string | null } {
  const name = cleanName(p.name);
  const phone = trimPhone(p.phone);
  const email = p.email?.trim() || null;
  if (!name || name.length > MAX_NAME_LENGTH) refuse({ code: "invalid", message: `A name is 1 to ${MAX_NAME_LENGTH} characters.`, fields: [{ path: "name", message: "name" }] });
  if (hasHiddenCharacters(name)) refuse({ code: "invalid", message: HIDDEN_CHARACTER_MESSAGE, fields: [{ path: "name", message: "hidden" }] });
  if (!isPhone(phone)) refuse({ code: "invalid", message: "That phone number doesn't look right.", fields: [{ path: "phone", message: "phone" }] });
  if (email && !isEmail(email)) refuse({ code: "invalid", message: "That email doesn't look right.", fields: [{ path: "email", message: "email" }] });
  return { name, phone, phoneKey: phoneKey(phone), email };
}

const teamName = (raw: string) =>
  cleanLeagueName(raw) ?? refuse({ code: "invalid", message: `A team needs a name of 1 to ${LIMITS.nameMax} characters.`, fields: [{ path: "name", message: "name" }] });

type Who = "operator" | "captain";

/** Locks league, season and team (in that order) and says who the code belongs to; a code that fits neither is a WrongCode. */
async function teamFor(ctx: LeagueContext): Promise<{ season: SeasonRow; team: LockedTeam; who: Who; archived: boolean }> {
  const league = (await ctx.tx.lockLeague(ctx.params.leagueId)) ?? notFound();
  const season = (await ctx.tx.lockSeason(league.id, ctx.params.seasonId)) ?? notFound();
  const team = (await lockTeam(ctx.tx, season.id, ctx.params.teamId)) ?? notFound();
  const who: Who | null = league.keyHash && ctx.keyHash === league.keyHash ? "operator" : ctx.keyHash === team.captainCodeHash ? "captain" : null;
  if (!who) throw new WrongCode(`team:${team.id}`);
  return { season, team, who, archived: league.archived };
}

const notArchived = (archived: boolean) => {
  if (archived) refused("This league is archived.");
};

function rosterView(rows: RosterRow[], who: Who) {
  return rows.map((r) => ({ id: r.id, name: r.displayName, role: r.role, ...(who === "operator" ? { phone: r.phone } : {}) }));
}

async function teamView(tx: LeagueTx, team: LockedTeam, who: Who) {
  return { id: team.id, seasonId: team.seasonId, divisionId: team.divisionId, name: team.name, withdrawn: team.withdrawn, roster: rosterView(await activeRoster(tx, team.id), who) };
}

export const TEAM_ROUTES: LeagueRoute[] = [
  {
    // A captain makes a team in an open season (the operator can too, with the same body, before the start).
    method: "POST",
    pattern: `${S}/teams`,
    access: "create",
    async run(ctx) {
      const body = await ctx.read(NewTeam, "A new team needs a name, a division and its captain's name and phone.");
      const captain = person(body.captain);
      const season = (await ctx.tx.lockSeason(ctx.params.leagueId, ctx.params.seasonId)) ?? notFound();
      if (season.status !== "open") refused(addTeamRefusal(season.status) ?? "This season isn't taking teams yet.");
      const division = (await ctx.tx.divisions(season.id)).find((d) => d.id === body.divisionId) ?? refused("That division isn't in this season.", "divisionId");
      const playerId = await playerFor(ctx.tx, captain);
      if (await activeTeamOf(ctx.tx, season.id, playerId)) refused("You're already on a team this season. Leave it first.", "captain.phone");
      const codes = { captain: privateCode(), join: joinCode(), leave: privateCode() };
      const id = await insertTeam(ctx.tx, { seasonId: season.id, divisionId: division.id, name: teamName(body.name), captainCodeHash: hashKey(codes.captain), joinCodeHash: hashKey(codes.join as DirectorKey) });
      if (!id) refused("This season already has a team with that name.", "name");
      const team = (await lockTeam(ctx.tx, season.id, id as string)) as LockedTeam;
      await addToRoster(ctx.tx, { teamId: team.id, seasonId: season.id, playerId, displayName: captain.name, role: "captain", leaveCodeHash: hashKey(codes.leave) });
      return { status: 201, data: { team: await teamView(ctx.tx, team, "captain"), captainCode: codes.captain, joinCode: codes.join, leaveCode: codes.leave } };
    },
  },
  {
    method: "GET",
    pattern: T,
    access: "code",
    async run(ctx) {
      const { team, who } = await teamFor(ctx);
      // The same team in a later season (Start next season, decision 0048): it opens with the same code.
      return { data: { team: await teamView(ctx.tx, team, who), as: who, later: await laterTeams(ctx.tx, ctx.params.leagueId, team.id) } };
    },
  },
  {
    method: "PATCH",
    pattern: T,
    access: "code",
    async run(ctx) {
      const patch = await ctx.read(TeamPatch, "A team change names its name or its division, nothing else.");
      const { season, team, who, archived } = await teamFor(ctx);
      notArchived(archived);
      if (patch.divisionId !== undefined) {
        const why = addTeamRefusal(season.status);
        if (why) refused(why, "divisionId");
        if (!(await ctx.tx.divisions(season.id)).some((d) => d.id === patch.divisionId)) refused("That division isn't in this season.", "divisionId");
      }
      const ok = await updateTeam(ctx.tx, team.id, { name: patch.name === undefined ? undefined : teamName(patch.name), divisionId: patch.divisionId });
      if (!ok) refused("This season already has a team with that name.", "name");
      return { data: { team: await teamView(ctx.tx, (await lockTeam(ctx.tx, season.id, team.id)) as LockedTeam, who) } };
    },
  },
  {
    // Withdraw: before the start the team goes; after, it stays marked withdrawn and its unplayed matches are forfeits.
    method: "DELETE",
    pattern: T,
    access: "code",
    async run(ctx) {
      const { season, team, archived } = await teamFor(ctx);
      notArchived(archived);
      if (season.status === "done" || season.status === "cancelled") refused("This season is over.");
      const how = withdrawOutcome(season.status);
      if (how === "delete") await deleteTeam(ctx.tx, team.id);
      else await withdrawTeam(ctx.tx, team.id);
      return { data: { withdrawn: true, removed: how === "delete" } };
    },
  },
  {
    // A new join code; the old link stops working.
    method: "POST",
    pattern: `${T}/join-code`,
    access: "code",
    async run(ctx) {
      const { team, archived } = await teamFor(ctx);
      notArchived(archived);
      const code = joinCode();
      await setJoinCode(ctx.tx, team.id, hashKey(code as DirectorKey));
      return { data: { joinCode: code } };
    },
  },
  {
    method: "POST",
    pattern: "/api/v1/leagues/join",
    access: "create",
    async run(ctx) {
      const body = await ctx.read(JoinBody, "Joining a team needs the team's join code and your name and phone.");
      const me = person(body);
      const found = (await findTeamByJoinCode(ctx.tx, hashKey(body.code as DirectorKey))) ?? refuse({ code: "not-found", message: "That join link doesn't work. Ask your captain for a new one." });
      const season = (await ctx.tx.lockSeason(found.leagueId, found.seasonId)) as SeasonRow;
      const team = (await lockTeam(ctx.tx, season.id, found.id)) as LockedTeam;
      const playerId = await playerFor(ctx.tx, me);
      const roster = await activeRoster(ctx.tx, team.id);
      const why = joinRefusal({ status: season.status, activeRoster: roster.length, rosterMax: season.rosterMax, onTeamThisSeason: (await activeTeamOf(ctx.tx, season.id, playerId)) !== null, teamWithdrawn: team.withdrawn });
      if (why) refused(why);
      const leave = privateCode();
      const rosterId = await addToRoster(ctx.tx, { teamId: team.id, seasonId: season.id, playerId, displayName: me.name, role: "player", leaveCodeHash: hashKey(leave) });
      return { status: 201, data: { team: { id: team.id, name: team.name, seasonId: season.id, leagueId: found.leagueId }, rosterId, leaveCode: leave } };
    },
  },
  {
    // A captain or the operator makes a player a captain (co-captain) or steps a captain down.
    // Stepping a captain down gives the team a new captain code (decision 0048 D-N03), answered
    // once here to whoever made the change: the person stepped down may hold the old one.
    method: "PATCH",
    pattern: `${T}/players/:rosterId`,
    access: "code",
    async run(ctx) {
      const { role } = await ctx.read(RoleBody, "A roster change is to captain or player.");
      const { team, who, archived } = await teamFor(ctx);
      notArchived(archived);
      const roster = await activeRoster(ctx.tx, team.id);
      const row = roster.find((r) => r.id === ctx.params.rosterId) ?? notFound();
      if (role === "player") {
        const why = captainLeaveRefusal(row.role === "captain", roster.filter((r) => r.role === "captain").length);
        if (why) refused("A team needs a captain. Make someone else captain first.");
      }
      const captainCode = row.role === "captain" && role === "player" ? await rotateCaptainCode(ctx.tx, team.id) : null;
      await setRole(ctx.tx, row.id, role);
      return { data: { team: await teamView(ctx.tx, team, who), ...(captainCode ? { captainCode } : {}) } };
    },
  },
  {
    // A captain or the operator removes a player, or the player leaves with their own leave code.
    // Any captain coming off, by anyone (operator, captain code or their own leave code), before
    // or after the start, gives the team a new captain code (decision 0048 D-N03). Nobody is
    // tracked as holding the code: any captain may have it, so the old one stops whenever a
    // captain goes. The new code is answered once to the operator or the captain-code bearer who
    // made the change. A captain leaving by themselves gets none (only `captainCodeChanged`): they
    // are off the team, and the captains who stay get the new code from the operator
    // (POST .../captain-code below).
    method: "DELETE",
    pattern: `${T}/players/:rosterId`,
    access: "code",
    async run(ctx) {
      const league = (await ctx.tx.lockLeague(ctx.params.leagueId)) ?? notFound();
      const season = (await ctx.tx.lockSeason(league.id, ctx.params.seasonId)) ?? notFound();
      const team = (await lockTeam(ctx.tx, season.id, ctx.params.teamId)) ?? notFound();
      const roster = await activeRoster(ctx.tx, team.id);
      const row = roster.find((r) => r.id === ctx.params.rosterId);
      const by: Who | "self" | null =
        league.keyHash !== null && ctx.keyHash === league.keyHash
          ? "operator"
          : ctx.keyHash === team.captainCodeHash
            ? "captain"
            : row?.leaveCodeHash != null && ctx.keyHash === row.leaveCodeHash
              ? "self"
              : null;
      if (!by) throw new WrongCode(`team:${team.id}`);
      if (!row) return notFound();
      if (season.status === "done" || season.status === "cancelled") refused("This season is over.");
      const why = captainLeaveRefusal(row.role === "captain", roster.filter((r) => r.role === "captain").length);
      if (why) refused(why);
      const captainCode = row.role === "captain" ? await rotateCaptainCode(ctx.tx, team.id) : null;
      await removeFromRoster(ctx.tx, row.id, leaveOutcome(season.status));
      if (captainCode && by === "self") return { data: { left: true, captainCodeChanged: true } };
      return { data: { left: true, ...(captainCode ? { captainCode } : {}) } };
    },
  },
  {
    // New captain code (decision 0048 D-N03): the operator key only. The team gets a new captain
    // code, answered once here to the operator to hand to the right captain; only its hash is
    // stored and the code is never logged, audited or kept. The old code, its device keys and any
    // account claim stop at once (0232's trigger). For a team whose captains are locked out, for
    // example after a captain left with their own leave code.
    method: "POST",
    pattern: `${T}/captain-code`,
    access: "operator",
    async run(ctx) {
      const league = ctx.league ?? notFound();
      notArchived(league.archived);
      const season = (await ctx.tx.lockSeason(league.id, ctx.params.seasonId)) ?? notFound();
      const team = (await lockTeam(ctx.tx, season.id, ctx.params.teamId)) ?? notFound();
      return { data: { captainCode: await rotateCaptainCode(ctx.tx, team.id) } };
    },
  },
];
