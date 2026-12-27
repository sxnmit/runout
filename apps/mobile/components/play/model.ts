// The Play tab (audit Dec 27, item 2): the phone's way in to rankings and practice, which had
// no tab, Home card or Me row before. It took the place of the News tab, which only ever said
// "Nothing yet" (there is no follow-a-hall or follow-a-league feature to fill it). Pure: the
// tab (app/(tabs)/play.tsx) lays these out.
import type { LeaderboardReply } from "@runout/api/rankings";
import { boardView, filterParams, leaderboardPath, type BoardFilter, type BoardView } from "../rankings/model.ts";
import type { ApiCall } from "../../lib/api.ts";

/** The tab shows everyone listed, provisional too, so a new hall's first players show; their rows say Provisional. */
export const PLAY_FILTER: BoardFilter = { gameType: null, venueId: null, provisional: true };

/** How many leaders the tab shows. */
export const TOP_COUNT = 5;

/** The read behind the tab's top players: the public leaderboard, no sign-in, TOP_COUNT rows. */
export const topPath = () => leaderboardPath(PLAY_FILTER, TOP_COUNT);

const query = new URLSearchParams(Object.entries(filterParams(PLAY_FILTER)).filter(([, v]) => v !== "")).toString();

/** Where each part of the tab leads. The full board opens with the same filter, so ranks match. */
export const PLAY_LINKS = {
  leaderboard: `/rankings${query ? `?${query}` : ""}`,
  mine: "/rankings/me",
  drills: "/drills",
  signIn: "/account/sign-in",
} as const;

export const PLAY_WORDS = {
  title: "Play",
  lead: "Rankings and practice.",
  top: "Top players",
  topDetail: "Everyone who chose to show on public rankings, from results halls send in.",
  board: "See the leaderboard",
  mine: "My rankings",
  mineDetail: "Your rating and matches. Choose whether you show on public rankings, and appeal a result.",
  signedOut: "Sign in to see your own rankings and choose whether you show on public rankings.",
  drills: "Drills",
  drillsDetail: "Practise with a plan, log your scores and watch them move.",
  openDrills: "Open drills",
} as const;

/** The top players part: the leaderboard's own view of the read, cut to TOP_COUNT rows. */
export function topView(call: ApiCall<LeaderboardReply> | null): BoardView {
  const v = boardView(PLAY_FILTER, call);
  return v.kind === "rows" ? { ...v, rows: v.rows.slice(0, TOP_COUNT) } : v;
}

/** The drills part's line about the built-in library: "12 drills built in, starter to advanced. Add your own too." */
export const drillsCount = (n: number) => (n > 0 ? `${n} drills built in, starter to advanced. Add your own too.` : PLAY_WORDS.drillsDetail);
