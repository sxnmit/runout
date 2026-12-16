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
--   - signup_settings: select, and update of `open` only, and only so the
--     row can be locked. Postgres lets a role lock a row (select ... for
--     update, which a sign-up needs to take turns with register_player and
--     with a director opening or closing sign-ups) only with update
--     privilege on at least one of its columns, and row security then
--     applies the role's update policy's `using`. The update policy's
--     `with check (false)` refuses every row an update would write, so the
--     server can lock the row but never really change `open`. Slice 4
--     (opening and closing sign-ups through the server) opens it up.
--   - Policies for runout_server only, so row security still applies to it.
--     No policy for anon or authenticated: deny by default, as before.
--
-- Everything is in one DO block, so it applies all at once or not at all
-- even when run outside a transaction (a re-run never leaves a moment with
-- the grants revoked and not yet given back). Not a top-level begin/commit:
-- the staging apply job runs each file in its own transaction with its
-- history row and refuses a file that ends or opens one itself. A re-run
-- after a later migration that grants more on these three tables takes
-- those grants back; that migration would then need running again.
--
-- It depends on 0012 (runout_server) and on none of 0007 to 0011 (open pull
-- requests). If PR #137 (self-cancel with a private code) merges first,
-- whatever it adds for the code is not granted here; issuing the code moves
-- into the server's route in a follow-up. Safe to run more than once.

do $migration$
begin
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

  -- Read any event's settings, and lock the row (using) but never write it (with check false).
  drop policy if exists "server locks sign-up settings" on public.signup_settings;
  drop policy if exists "server reads sign-up settings" on public.signup_settings;
  create policy "server reads sign-up settings" on public.signup_settings
    for select to runout_server using (true);
  create policy "server locks sign-up settings" on public.signup_settings
    for update to runout_server using (true) with check (false);
end
$migration$;
