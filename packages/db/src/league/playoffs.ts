// Playoff statements (docs/specs/leagues.md, L6). No rules: the server decides
// with @runout/domain/league and calls these inside one LeagueTx.

import type { LeagueTx } from "./store.ts";

export type PlayoffDraft = { divisionId: string; week: number; playDate: string; slot: number; home: string; away: string };

export async function insertPlayoffFixtures(tx: LeagueTx, seasonId: string, drafts: readonly PlayoffDraft[]): Promise<void> {
  if (drafts.length === 0) return;
  await tx.sql.query(
    `insert into league.fixtures (season_id, division_id, stage, week, play_date, home_team_id, away_team_id, playoff_slot)
     select $1::uuid, f.division_id, 'playoff', f.week, f.play_date, f.home, f.away, f.slot
       from jsonb_to_recordset($2::jsonb) as f(division_id uuid, week smallint, play_date date, home uuid, away uuid, slot smallint)`,
    [seasonId, drafts.map((d) => ({ division_id: d.divisionId, week: d.week, play_date: d.playDate, home: d.home, away: d.away, slot: d.slot }))],
  );
}
