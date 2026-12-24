// The standings' rank gutter while play is on (review 2, item 6): everyone still in gets a rank
// by lives, shared ranks as "T1", so the gutter is never an empty column. Placed players keep
// their place. Pure, so tests check it without a phone.

export type RankInput = { lives: number; place: number | null };

/**
 * One gutter label per row, in the rows' order: a placed row shows `fmt(place)`; while the event
 * is running, a row still in with no place shows its rank among those still in (one more than
 * the number with more lives), "T" and the number when others share it; anything else shows
 * nothing. Before the draw (setup) and after a finish nobody is ranked by lives.
 */
export function gutterRanks(rows: RankInput[], running: boolean, fmt: (place: number) => string): (string | null)[] {
  const inPlay = rows.filter((r) => r.lives > 0 && r.place == null).map((r) => r.lives);
  return rows.map((r) => {
    if (r.place != null) return fmt(r.place);
    if (!running || r.lives <= 0) return null;
    const rank = 1 + inPlay.filter((l) => l > r.lives).length;
    const shared = inPlay.filter((l) => l === r.lives).length > 1;
    return shared ? `T${rank}` : fmt(rank);
  });
}
