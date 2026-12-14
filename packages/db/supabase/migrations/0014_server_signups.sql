-- Logic migration slice 3, part B (docs/decisions/0006-logic-in-repo.md,
-- "Slice 3B notes"): the public sign-up can go through our own server routes
-- (GET /api/v1/events/:id/signup and POST /api/v1/events/:id/signups) instead
-- of signup_info and register_player. The rules live in TypeScript
-- (packages/domain/src/signup.ts, decideSignup); the database only locks,
-- reads and writes what the server decided.
--
-- This script only adds grants and policies for runout_server (0012). It
-- changes no row, and takes nothing from anon or authenticated:
-- register_player, signup_info and every other function keep their grants,
-- so the page's old path works exactly as before. Revoking them is slice 3's
-- close-out.
--
-- What the server gets, and why:
--   - players: select and insert. A sign-up finds a returning player by
--     phone, or adds a new one. Never update or delete: a later sign-up never
--     changes a player row, because anyone can type any phone.
--   - registrations: select and insert, and update only the columns a
--     withdrawn player coming back rewrites (register_player rewrites the
--     same ones). Never the event, the player, the source or the entry link,
--     never a delete.
--   - signup_settings: select, and update of `open` only. The server never
--     writes it in this slice. Postgres lets a role lock a row (select ...
--     for update, which a sign-up needs to take turns with register_player
--     and with a director opening or closing sign-ups) only with update
--     privilege on at least one of its columns. `open` is the column slice 4
--     (opening and closing sign-ups through the server) writes anyway.
--   - One policy per table for runout_server only, so row security still
--     applies to it. No policy for anon or authenticated: deny by default,
--     as before.
--
-- It depends on 0012 (runout_server) and on none of 0007 to 0011 (open pull
-- requests). If PR #137 (self-cancel with a private code) merges first,
-- whatever it adds for the code is not granted here; issuing the code moves
-- into the server's route in a follow-up. Safe to run more than once.

-- Revoking first makes a re-run start from nothing (column grants included).
revoke all on public.players, public.registrations, public.signup_settings from runout_server;

grant select, insert on public.players to runout_server;
grant select, insert on public.registrations to runout_server;
grant update (status, name, phone, email, fargo_id, fargo_rating, skill, created_at) on public.registrations to runout_server;
grant select on public.signup_settings to runout_server;
grant update (open) on public.signup_settings to runout_server;

drop policy if exists "server signs players up" on public.players;
create policy "server signs players up" on public.players
  for all to runout_server using (true) with check (true);

drop policy if exists "server signs players up" on public.registrations;
create policy "server signs players up" on public.registrations
  for all to runout_server using (true) with check (true);

drop policy if exists "server locks sign-up settings" on public.signup_settings;
create policy "server locks sign-up settings" on public.signup_settings
  for all to runout_server using (true) with check (true);
