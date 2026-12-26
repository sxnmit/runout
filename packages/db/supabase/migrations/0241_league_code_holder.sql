-- Who holds a league team's captain code, on record (docs/decisions/0048-next-season.md D-N03).
--
-- Start next season brings a team into the new season with the same captain
-- code only while everyone who could hold that code comes back. Until now the
-- holder was found by time: the row whose joined_at equals the team's
-- created_at. A brought-back team's rows are all written in one transaction,
-- so every one of them matched, and removing the real holder before the start
-- deleted their row with nothing left to say they had the code. This file puts
-- it on record instead:
--
--   league.roster.holds_code       true on the one row whose person was given
--                                  the team's current captain code: the person
--                                  who made the team, or that same person
--                                  brought back into a later season. A role
--                                  change never moves it. At most one per team.
--   league.teams.code_from_operator true when the team's current captain code
--                                  was answered to the league operator (a new
--                                  code from Start next season, or from the
--                                  operator removing the holder), who passes
--                                  it to a captain. No roster row holds it then.
--
-- Neither is personal data: two booleans beside rows that already exist. The
-- server sets them on insert (0120's table grants) and clears or sets them in
-- place (the column grants below); nothing else changes.
--
-- Existing teams: the row added with the team in its own transaction (same
-- joined_at as the team's created_at, the one the team route writes) is marked,
-- one per team. That happens only when the column is first added, so running
-- this again never marks a holder on a team whose code has changed since.
--
-- To take it back: drop index league.roster_one_code_holder; alter table
-- league.roster drop column holds_code; alter table league.teams drop column
-- code_from_operator.

alter table league.teams add column if not exists code_from_operator boolean not null default false;

do $migration$
begin
  if not exists (
    select 1 from information_schema.columns where table_schema = 'league' and table_name = 'roster' and column_name = 'holds_code'
  ) then
    alter table league.roster add column holds_code boolean not null default false;
    update league.roster r set holds_code = true
      from (
        select distinct on (m.team_id) m.id
          from league.roster m
          join league.teams t on t.id = m.team_id
         where m.joined_at = t.created_at
         order by m.team_id, m.role = 'captain' desc, m.id
      ) first_row
     where r.id = first_row.id;
  end if;

  grant update (holds_code) on league.roster to runout_server;
  grant update (code_from_operator) on league.teams to runout_server;
end
$migration$;

create unique index if not exists roster_one_code_holder on league.roster (team_id) where holds_code;
