-- Leagues: one account-to-player link (build scope, Dec 17, ASSUMED medium).
--
-- Accounts link a signed-in account to a player through the accounts area's
-- account_players table (0100). A roster row already names its player
-- (league.roster.player_id), so a signed-in account finds its league rows
-- through account_players -> player_id (issue #320), and a roster row needs
-- no account_id of its own. 0120 added one as a nullable hook; nothing reads
-- or writes it. It can't be dropped here, because 0120 is re-runnable and
-- grants on it, so this file closes it instead: always null, and the server
-- role can no longer write it.
--
-- league.leagues.account_id stays: it says which account runs a league (the
-- operator key's future home), not which player an account is.
--
-- Safe to run more than once, also after 0120 runs again.

revoke update (account_id) on league.roster from runout_server;

do $migration$
begin
  if not exists (select 1 from pg_constraint where conname = 'roster_account_id_unused') then
    alter table league.roster add constraint roster_account_id_unused check (account_id is null);
  end if;
end
$migration$;

comment on column league.roster.account_id is
  'Unused (0122). A roster row reaches an account only through player_id and accounts'' account_players.';
