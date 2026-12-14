-- Logic migration slice 1 (docs/decisions/0006-logic-in-repo.md): a director's
-- save can go through our own server route (PUT /api/v1/events/:id) instead of
-- save_tournament. The rules live in TypeScript (packages/domain/src/save.ts);
-- the database only locks the row and stores what the server decided.
--
-- This script only adds. It changes no row and takes nothing away:
--   - runout_server, the role the server connects as. Created with no login
--     and no password, so this file holds no secret. Login and its password
--     are turned on by hand, per project, outside any migration (README,
--     "The server's database login").
--   - select, insert and update on public.tournaments and public.tournament_keys
--     for that role, and one policy on each, so row security still applies to it.
--   - tournament_keys.last_save_id: the Idempotency-Key of the last save the
--     server accepted, so a retry of a save whose reply was lost is answered
--     again instead of being called a conflict.
-- save_tournament, its grants, and what anon and authenticated can do are
-- untouched: apps that call the function keep working. Revoking it is a later,
-- separate close-out.
--
-- It lands after 0007 to 0011 (open pull requests #79, #76, #80, #131, #137)
-- and depends on none of them. Safe to run more than once.

do $$
begin
  create role runout_server nologin noinherit;
exception when duplicate_object then null;
end $$;

-- Created without superuser, createdb, createrole, replication or bypassrls
-- (the defaults). No alter role here: on Supabase the migration runs as a role
-- that may not name those attributes, and running this again must not turn
-- off the login set up by hand.

grant usage on schema public to runout_server;

-- Supabase's default grants give new tables to anon and authenticated only, so
-- the server role starts with nothing. It gets exactly what a save needs.
revoke all on public.tournaments, public.tournament_keys from runout_server;
grant select, insert, update on public.tournaments, public.tournament_keys to runout_server;

drop policy if exists "server saves events" on public.tournaments;
create policy "server saves events" on public.tournaments
  for all to runout_server using (true) with check (true);

drop policy if exists "server saves keys" on public.tournament_keys;
create policy "server saves keys" on public.tournament_keys
  for all to runout_server using (true) with check (true);

alter table public.tournament_keys add column if not exists last_save_id text;
