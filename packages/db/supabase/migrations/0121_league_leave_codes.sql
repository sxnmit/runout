-- Leagues L3 (docs/specs/leagues.md): a player who joins a team gets a private
-- leave code, shown once, so they can leave the team without an account (until
-- Accounts lands, D-B05). Only its SHA-256 is stored. The server writes it on
-- insert (0120's table grant); nothing ever updates it. Safe to run more than once.

alter table league.roster add column if not exists leave_code_hash text;

do $migration$
begin
  if not exists (select 1 from pg_constraint where conname = 'roster_leave_code_hash_check') then
    alter table league.roster add constraint roster_leave_code_hash_check check (leave_code_hash ~ '^[0-9a-f]{64}$');
  end if;
end
$migration$;

create unique index if not exists roster_leave_code_hash on league.roster (leave_code_hash) where leave_code_hash is not null;
