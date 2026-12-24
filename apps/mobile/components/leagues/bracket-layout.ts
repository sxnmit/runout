// The playoff bracket as the phone draws it: each division's rounds as columns, left to right,
// with the rounds still to come filled in from the winners so far, scores from the schedule,
// byes, the champion, and this phone's own teams marked. Pure, so Node tests run it.
// The server decides every winner (packages/api/src/server/league/playoffs.ts); this only reads.

import type { Fixture, MyLeaguesReply, PlayoffDivision, PlayoffMatch, PlayoffsView, Season } from "./types.ts";
import type { TeamCode } from "./codes.ts";
import { dayLabel } from "./view.ts";

/** One side of a match box: a team, or a place still to be decided. */
export type BracketSide = {
  id: string | null;
  name: string;
  /** Games won in this match, once a result is in ("" before). */
  games: string;
  won: boolean;
  lost: boolean;
  mine: boolean;
};

export type BracketMatch = {
  key: string;
  /** "won" has a winner; "waiting" has both teams and no winner yet; "bye" moves the one team on; "later" waits on earlier rounds. */
  state: "won" | "waiting" | "bye" | "later";
  home: BracketSide;
  away: BracketSide;
  /** A line under the match: the day, "Waiting for the result", "Bye", or "". */
  note: string;
  mine: boolean;
  label: string;
};

export type BracketRound = { key: string; title: string; day: string; later: boolean; matches: BracketMatch[] };

export type BracketDivision = {
  id: string;
  name: string;
  rounds: BracketRound[];
  champion: { name: string; mine: boolean } | null;
  /** True when one of this phone's teams plays in this division's playoff. */
  mine: boolean;
};

export type BracketEmpty = { title: string; text: string };

export type BracketLayout = { divisions: BracketDivision[]; empty: BracketEmpty | null; finished: boolean };

export const TO_COME = "To be decided";

/** "Final", "Semifinals", "Quarterfinals", else "Round 1", "Round 2", counted from the end. */
export function roundTitle(index: number, total: number): string {
  const fromEnd = total - 1 - index;
  if (fromEnd === 0) return "Final";
  if (fromEnd === 1) return "Semifinals";
  if (fromEnd === 2) return "Quarterfinals";
  return `Round ${index + 1}`;
}

/** How many rounds a bracket with this many first-round matches has, the final included. */
export function roundCount(firstRoundMatches: number): number {
  if (firstRoundMatches <= 1) return firstRoundMatches;
  return Math.ceil(Math.log2(firstRoundMatches)) + 1;
}

/** The teams this phone stands for in this season: codes held here and the signed-in person's current rows. */
export function myTeamIds(seasonId: string, saved: readonly TeamCode[], reply: MyLeaguesReply | null): Set<string> {
  const out = new Set<string>();
  for (const s of saved) if (s.seasonId === seasonId) out.add(s.teamId);
  for (const r of reply?.rows ?? []) if (r.season.id === seasonId && r.leftAt === null) out.add(r.team.id);
  return out;
}

type Team = { id: string; name: string } | null;

const side = (team: Team, games: string, winner: string | null, mine: ReadonlySet<string>): BracketSide => ({
  id: team?.id ?? null,
  name: team?.name || (team ? "Team" : TO_COME),
  games,
  won: !!team && winner === team.id,
  lost: !!team && !!winner && winner !== team.id,
  mine: !!team && mine.has(team.id),
});

function matchLabel(round: string, n: number, m: Omit<BracketMatch, "label" | "key">): string {
  const parts = [`${round}, match ${n}`];
  const name = (s: BracketSide) => `${s.name}${s.mine ? " (your team)" : ""}${s.games ? ` ${s.games}` : ""}`;
  if (m.state === "bye") parts.push(`${name(m.home)} has a bye`);
  else parts.push(`${name(m.home)} against ${name(m.away)}`);
  if (m.state === "won") parts.push(`${m.home.won ? m.home.name : m.away.name} won`);
  if (m.note && m.state !== "bye") parts.push(m.note);
  return parts.join(". ");
}

function fromServer(m: PlayoffMatch, scores: ReadonlyMap<string, Fixture>, mine: ReadonlySet<string>, today: string): Omit<BracketMatch, "label" | "key"> {
  const f = scores.get(m.id);
  const result = f?.result ?? null;
  const winner = m.winner?.id ?? null;
  // A bye: one team and nobody against it moves straight on.
  const bye = !!m.home !== !!m.away;
  const home = side(m.home ?? m.away, result && !bye ? String(result.homeGames) : "", bye ? (m.home ?? m.away)?.id ?? null : winner, mine);
  const away = bye ? { ...side(null, "", null, mine), name: "Bye" } : side(m.away, result ? String(result.awayGames) : "", winner, mine);
  const state = bye ? "bye" : winner ? "won" : "waiting";
  let note = "";
  if (state === "bye") note = "Bye";
  else if (state === "waiting") {
    if (f && (f.status === "postponed" || f.status === "cancelled")) note = f.status === "postponed" ? "Postponed" : "Cancelled";
    else if (result) note = result.state === "disputed" ? "Result disputed" : "Waiting for the result to count";
    else note = m.playDate && m.playDate < today ? "Waiting for the result" : dayLabel(m.playDate);
  } else note = dayLabel(m.playDate);
  return { state, home, away, note, mine: home.mine || away.mine };
}

/** One division's columns: the rounds the server has made, then the rounds still to come. */
function divisionLayout(d: PlayoffDivision, scores: ReadonlyMap<string, Fixture>, mine: ReadonlySet<string>, today: string): BracketDivision {
  const made = [...d.rounds].sort((a, b) => a.week - b.week).filter((r) => r.matches.length > 0);
  const total = Math.max(made.length, roundCount(made[0]?.matches.length ?? 0));
  const rounds: BracketRound[] = [];
  // Who moves on from the round before, by slot, for filling in rounds not made yet.
  let carried: Team[] = [];
  for (let i = 0; i < total; i++) {
    const title = roundTitle(i, total);
    const real = made[i];
    let matches: BracketMatch[];
    if (real) {
      const sorted = [...real.matches].sort((a, b) => a.slot - b.slot);
      matches = sorted.map((m, n) => {
        const body = fromServer(m, scores, mine, today);
        return { key: m.id, ...body, label: matchLabel(title, n + 1, body) };
      });
      carried = sorted.map((m) => (m.home && !m.away ? m.home : !m.home && m.away ? m.away : m.winner));
    } else {
      const next: Team[] = [];
      matches = [];
      for (let k = 0; k < carried.length; k += 2) {
        const odd = k + 1 >= carried.length;
        const home = carried[k] ?? null;
        const away = odd ? null : (carried[k + 1] ?? null);
        const body: Omit<BracketMatch, "label" | "key"> = {
          state: "later",
          home: side(home, "", null, mine),
          away: side(away, "", null, mine),
          note: "",
          mine: (!!home && mine.has(home.id)) || (!!away && mine.has(away.id)),
        };
        matches.push({ key: `later-${i}-${k / 2}`, ...body, label: matchLabel(title, k / 2 + 1, body) });
        next.push(null);
      }
      carried = next;
    }
    const day = real ? dayLabel([...real.matches].map((m) => m.playDate).sort()[0] ?? "") : "";
    rounds.push({ key: real ? `w${real.week}` : `later-${i}`, title, day, later: !real, matches });
  }
  const champion = d.champion ? { name: d.champion.name, mine: mine.has(d.champion.id) } : null;
  return { id: d.id, name: d.name, rounds, champion, mine: rounds.some((r) => r.matches.some((m) => m.mine)) };
}

/** Words for a season with no bracket to draw. */
export function emptyPlayoffs(season: Pick<Season, "status" | "playoffTeams">): BracketEmpty {
  if (season.status === "cancelled") return { title: "Season cancelled", text: "This season was cancelled, so there are no playoffs." };
  if (season.status === "done") return { title: "Season finished", text: "This season finished without playoffs. The final standings are under Standings." };
  if (season.playoffTeams === 0) return { title: "No playoffs this season", text: "This season ends with the regular season. The standings decide it." };
  return {
    title: "No playoffs yet",
    text: `The top ${season.playoffTeams} teams in each division make the playoffs. The bracket shows here once the regular season ends and the league starts them.`,
  };
}

/**
 * The whole tab: divisions with a bracket (this phone's team's division first), or the words
 * for none. `fixtures` is the season's schedule, which carries the playoff scores.
 */
export function bracketLayout(view: PlayoffsView, fixtures: readonly Fixture[], mine: ReadonlySet<string>, today: string): BracketLayout {
  const scores = new Map(fixtures.filter((f) => f.stage === "playoff").map((f) => [f.id, f]));
  const divisions = view.divisions.filter((d) => d.rounds.some((r) => r.matches.length > 0)).map((d) => divisionLayout(d, scores, mine, today));
  divisions.sort((a, b) => Number(b.mine) - Number(a.mine));
  const finished = view.season.status === "done";
  return { divisions, empty: divisions.length === 0 ? emptyPlayoffs(view.season) : null, finished };
}

/** The line above a bracket: who won it, or how far along it is. */
export function bracketHeadline(d: BracketDivision, finished: boolean): string {
  if (d.champion) return `Champion: ${d.champion.name}${d.champion.mine ? " (your team)" : ""}`;
  if (finished) return "The season finished before this bracket did.";
  let at = d.rounds.length - 1;
  while (at >= 0 && d.rounds[at].later) at--;
  if (at < 0) return "";
  const current = d.rounds[at];
  const next = d.rounds[at + 1];
  // Every match of the round decided and the league hasn't made the next one yet.
  if (next && current.matches.every((m) => m.state === "won" || m.state === "bye")) return `${next.title} next`;
  return `${current.title} in play`;
}

/** The tab a season page opens on: the bracket during playoffs or once a finished season had one, else the schedule. */
export function openingTab(season: Pick<Season, "status">, fixtures: readonly Pick<Fixture, "stage">[]): "playoffs" | "schedule" {
  if (season.status === "playoffs") return "playoffs";
  return season.status === "done" && fixtures.some((f) => f.stage === "playoff") ? "playoffs" : "schedule";
}

/** The title of the card when the bracket read fails. */
export function playoffsFailTitle(code: string): string {
  return code === "offline" || code === "timeout" ? "You're offline" : "Couldn't load the playoffs";
}

/** Whether the rounds run past the screen, so the bracket needs a sideways swipe (widths in points). */
export function needsSwipe(contentWidth: number, viewWidth: number): boolean {
  return viewWidth > 0 && contentWidth > viewWidth + 1;
}
