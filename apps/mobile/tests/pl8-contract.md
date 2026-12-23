# PL8 Leagues in the app: contract for the Builder

Written by the Tester (test-first pair, Team C) before any code. `tests/pl8-leagues.test.ts`
fails until this is built. The four logic files under `components/leagues/` exist as stubs
that throw "not built"; replace their bodies, keep the names and types. `types.ts` is done
(restated from apps/events/lib/leagues/types.ts). Behaviour mirrors the web league screens
(apps/events/app/leagues, apps/events/lib/leagues) and the routes in
packages/api/src/server/league. No server change. Journeys: G2 to G5 and G7 (Notion "Runout v1
App Store release", G8).

## Acceptance (one test block per line)

1. **Invite link.** `inviteCodeFrom(input)` gives the join code from
   `https://runout-dev.vercel.app/leagues/team/join#<code>` (or `#code=<code>`),
   `runout://leagues/team/join#<code>`, or a bare pasted code; null for any other host, path,
   http, or a code that isn't 8 to 64 of `A-Z a-z 0-9 _ -`. `app/leagues/team/join.tsx` reads
   the whole opened address with expo-linking (the fragment never reaches route params) and
   passes it through `inviteCodeFrom`.
2. **Join a team.** `joinProblems(form)` names the empty or bad name and phone before
   anything is sent (same rules as `@runout/domain/signup`). `joinTeam(deps, form)` sends
   `POST /api/v1/leagues/join` `{ code, name, phone, email? }` with no Authorization header,
   saves `{ role: "player", rosterId, leaveCode, ... }` in the team codes store and answers
   `{ ok: true, path: "/leagues/team/<league>/<season>/<team>" }`. A refusal answers the
   server's words and field; offline or refused saves nothing.
3. **Codes stay on the phone, in the secure store.** `createTeamCodes(store)` has
   `list`, `get(teamId)`, `put(entry)` (merges into what is held for that team), `remove(teamId)`.
   Keys use only `A-Z a-z 0-9 . _ -`; an unreadable entry counts as nothing.
4. **Captain code.** `saveCaptainCode(deps, ref, code)` checks the code with
   `GET .../teams/:teamId` sent as `Authorization: Bearer <code>`. `as: "captain"` saves it
   (role captain, leave code kept); wrong-key or no-key answers
   "That isn't this team's captain code." and saves nothing; `as: "operator"` answers
   "That's the league's operator key. Run the league on the web." and saves nothing.
5. **Schedule.** `calls.schedule`, `calls.standings` and `calls.league` are public reads sent
   with no Authorization even when signed in. `teamMatches(fixtures, teamId)` is the team's
   matches in play order; `nextMatch(fixtures, teamId, today)` is the first unplayed,
   uncancelled match on or after today; `matchLine(fixture, teamId)` gives
   `{ opponent, date, score, status }` with "Bye", "Postponed", "Cancelled", "Forfeit" words.
6. **Enter and confirm results.** `resultActions(fixture, season, teamId, isCaptain)` is
   `["enter"]` with no result, `["confirm", "dispute"]` when the other side entered it,
   `["waiting"]` when this side did, `["enter"]` again when disputed, `[]` for a bye, a
   cancelled or forfeit match, a confirmed result, a season not in play or a non-captain.
   `scoreBody(home, away, gamesPerMatch, stage)` refuses what `resultRefusal` refuses (whole
   numbers, the right total, no playoff tie). `calls.enterResult`, `calls.confirm` and
   `calls.dispute` send the captain code as the bearer, never the sign-in token. Entering a
   disputed result again resends once with the `rev` a `stale` answer hands back.
7. **Standings.** `standingsTable(view, divisionId)` is the division's rows by rank with
   withdrawn teams marked ("Withdrawn"), and `waiting` is the season's `pending` count with
   `waitingText` "1 result waiting to be confirmed" / "2 results ..." / "" for none.
8. **My leagues.** `calls.mine()` is `GET /api/v1/leagues/me` with the sign-in required: signed
   out it answers not-signed-in and sends nothing. `myLeaguesView(reply, saved)` splits
   `current` (not left, season not done or cancelled) from `past`, each with the team page
   path and `captainHere`; teams held on this phone but not in the reply (joined before signing
   in) come under `onThisPhone`. Signed out, the saved teams still show.
9. **Leave a team.** `leaveTeam(deps, ref)` sends `DELETE .../teams/:teamId/players/:rosterId`
   with the saved leave code as the bearer, and on success removes the saved entry; a refusal
   keeps it.
10. **Screens.** These files exist with a default export and reach the server only through
    `components/leagues/calls.ts` and the codes only through `components/leagues/codes.ts`
    (no `fetch(`, no `@/lib/api` import, no plain storage, no `console.`). Screens get their
    `LeagueDeps` from `appLeagueDeps()` in `components/leagues/app-deps.ts` (the app's `api`
    and `createTeamCodes(deviceStore())`), kept out of calls.ts so Node tests can load calls.ts.
    Files: `app/leagues/index.tsx` (My leagues),
    `app/leagues/[leagueId]/[seasonId].tsx` (Schedule and Standings tabs),
    `app/leagues/team/[leagueId]/[seasonId]/[teamId].tsx` (team page: roster, matches, result
    tools, captain code, leave), `app/leagues/team/join.tsx`. Components:
    `components/leagues/schedule-list.tsx` `ScheduleList`, `standings-table.tsx`
    `StandingsTable`, `result-form.tsx` `ResultForm`, `join-form.tsx` `JoinForm` (props below).

## Interfaces

```ts
// components/leagues/types.ts (done): Season, Fixture, ScheduleView, StandingsView, TeamView,
// MyLeagueRow, MyLeaguesReply, JoinReply, ResultReply, PublicLeague.

// components/leagues/invite.ts
export const INVITE_PATH = "/leagues/team/join";
export function inviteCodeFrom(input: string): string | null;

// components/leagues/codes.ts
export type TeamCode = {
  leagueId: string; seasonId: string; teamId: string; teamName: string;
  role: "captain" | "player";
  captainCode?: string; rosterId?: string; leaveCode?: string;
  at: string; // ISO time saved
};
export function createTeamCodes(store: KeyStore): {
  list(): Promise<TeamCode[]>; get(teamId: string): Promise<TeamCode | null>;
  put(entry: TeamCode): Promise<TeamCode>; remove(teamId: string): Promise<void>;
};
export type TeamCodes = ReturnType<typeof createTeamCodes>;

// components/leagues/calls.ts
export type TeamRef = { leagueId: string; seasonId: string; teamId: string };
export type FixtureRef = { leagueId: string; seasonId: string; fixtureId: string };
export type Outcome<T = undefined> = { ok: true; data: T } | { ok: false; message: string; field: string | null; code: string };
export function leagueCalls(api: Api): {
  league(leagueId: string): Promise<ApiCall<{ league: PublicLeague }>>;
  schedule(leagueId: string, seasonId: string): Promise<ApiCall<ScheduleView>>;
  standings(leagueId: string, seasonId: string): Promise<ApiCall<StandingsView>>;
  team(ref: TeamRef, code: string): Promise<ApiCall<{ team: TeamView; as: "captain" | "operator" }>>;
  join(body: { code: string; name: string; phone: string; email?: string }): Promise<ApiCall<JoinReply>>;
  enterResult(ref: FixtureRef, captainCode: string, body: { homeGames: number; awayGames: number; rev?: number }): Promise<ApiCall<ResultReply>>;
  confirm(ref: FixtureRef, captainCode: string): Promise<ApiCall<ResultReply>>;
  dispute(ref: FixtureRef, captainCode: string): Promise<ApiCall<ResultReply>>;
  leave(ref: TeamRef, rosterId: string, leaveCode: string): Promise<ApiCall<{ left: true }>>;
  mine(): Promise<ApiCall<MyLeaguesReply>>;
};
export type LeagueDeps = { api: Api; codes: TeamCodes; now?: () => Date };
export type JoinForm = { code: string; name: string; phone: string; email: string };
export function joinTeam(deps: LeagueDeps, form: JoinForm): Promise<Outcome<{ path: string; team: TeamCode }>>;
export function saveCaptainCode(deps: LeagueDeps, ref: TeamRef & { teamName: string }, code: string): Promise<Outcome<{ team: TeamCode }>>;
export function sendResult(deps: LeagueDeps, ref: FixtureRef, captainCode: string, scores: { homeGames: number; awayGames: number }, disputed: boolean): Promise<Outcome<ResultReply>>;
export function leaveTeam(deps: LeagueDeps, ref: TeamRef): Promise<Outcome>;

// components/leagues/app-deps.ts (screens only; not loaded by tests)
export function appLeagueDeps(): LeagueDeps;

// components/leagues/view.ts
export const teamPath: (ref: TeamRef) => string; // "/leagues/team/<l>/<s>/<t>", each id encoded
export const seasonPath: (leagueId: string, seasonId: string) => string; // "/leagues/<l>/<s>"
export function joinProblems(form: JoinForm): Partial<Record<"name" | "phone" | "email" | "code", string>>;
export function teamMatches(fixtures: readonly Fixture[], teamId: string): Fixture[];
export function nextMatch(fixtures: readonly Fixture[], teamId: string, today: string): Fixture | null;
export function matchLine(f: Fixture, teamId: string): { opponent: string; date: string; score: string; status: string };
export type ResultAction = "enter" | "confirm" | "dispute" | "waiting";
export function resultActions(f: Fixture, season: Pick<Season, "status">, teamId: string, isCaptain: boolean): ResultAction[];
export function scoreBody(home: string, away: string, gamesPerMatch: number, stage: "regular" | "playoff"):
  { ok: true; homeGames: number; awayGames: number } | { ok: false; message: string };
export function standingsTable(view: StandingsView, divisionId: string): { rows: (StandingsRow & { mark: string })[]; waiting: number; waitingText: string };
export type MyLeagueItem = { rosterId: string | null; teamName: string; leagueName: string; seasonName: string; role: "captain" | "player"; path: string; captainHere: boolean };
export function myLeaguesView(reply: MyLeaguesReply | null, saved: readonly TeamCode[]): { current: MyLeagueItem[]; past: MyLeagueItem[]; onThisPhone: MyLeagueItem[] };
```

## Component props

```ts
ScheduleList({ fixtures: Fixture[]; teamId?: string; today: string })
StandingsTable({ view: StandingsView; divisionId: string })
ResultForm({ fixture: Fixture; gamesPerMatch: number; disputed: boolean; onSubmit(scores: { homeGames: number; awayGames: number }): Promise<string | null> }) // null = sent, else the message to show
JoinForm({ code: string | null; onJoined(path: string): void })
```

## Not covered by unit tests (QA walk on a runout-dev preview)

- Line 1: an invite link opened from Messages or the camera lands on Join with the code filled.
- Lines 4 and 6: two captains on two phones: enter, confirm, dispute, enter again.
- Line 8: signed in, My leagues lists a team joined on the web with the same account's player.
- Line 10: every screen renders, reads well in the dark theme and works with VoiceOver labels.
