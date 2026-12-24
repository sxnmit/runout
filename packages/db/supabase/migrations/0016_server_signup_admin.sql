-- Logic migration slice 4 (docs/decisions/0006-logic-in-repo.md, "Slice 4
-- notes"): the director's side of sign-ups can go through our own server
-- routes (GET /api/v1/events/:id/signups, PUT /api/v1/events/:id/signup-settings
-- and PATCH /api/v1/events/:id/signups/:registrationId) instead of
-- load_registrations, set_signup and set_registration_status. The rules live
-- in TypeScript (packages/domain/src/signup.ts: settingsRefusal, toPromote);
-- the database only locks, reads and writes what the server decided.
--
-- This script only adds grants and policies for runout_server (0012). It
-- changes no row, and takes nothing from anon or authenticated: set_signup,
-- load_registrations, set_registration_status and every other function keep
-- their grants, so the director's old path works exactly as before. Revoking
-- them is slice 4's close-out.
--
-- What the server gets, on top of 0014, and why:
--   - signup_settings: insert of (event_id, open, cap), because opening
--     sign-ups for the first time makes the event's row, as set_signup does;
--     and update of (open, cap), because opening, closing and the spots are
--     what a director changes. 0014 granted update of `open` only so the row
--     could be locked, with an update policy that refused every write; that
--     policy is replaced here by one that lets the server write the row. No
--     delete, and never the event id.
--   - registrations: nothing new. Confirm, waitlist, remove and promotion
--     change only `status`, which 0014 already lets the server update.
--   - players, tournaments, tournament_keys: nothing new. The key check reads
--     tournament_keys and the event's kind reads tournaments, both already
--     readable (0012).
--   - Policies for runout_server only, so row security still applies to it.
--     No policy for anon or authenticated: deny by default, as before.
--
-- Everything is in one DO block, so it applies all at once or not at all
-- even when run outside a transaction. Not a top-level begin/commit: the
-- staging apply job runs each file in its own transaction with its history
-- row and refuses a file that ends or opens one itself. Re-running 0014 on
-- its own after this takes back this script's grants (0014 revokes first) and
-- puts its lock-only policy back beside this one; run this script again
-- after it.
--
-- It depends on 0012 and 0014, and on none of 0007 to 0011 or 0015 (open
-- pull requests). If PR #137 (self-cancel with a private code) merges first:
-- its cancel_signup promotes through promote_waitlist under the same settings
-- lock, so the lock order holds, and its newer load_registrations adds a
-- cancellation time the server's list does not read yet (a follow-up, with
-- whatever grant that column needs). Safe to run more than once.

do $migration$
begin
  grant insert (event_id, open, cap) on public.signup_settings to runout_server;
  grant update (open, cap) on public.signup_settings to runout_server;

  -- 0014's update policy let the server lock the row but write nothing
  -- (with check false). The director's routes write it, so it is replaced.
  drop policy if exists "server locks sign-up settings" on public.signup_settings;
  drop policy if exists "server writes sign-up settings" on public.signup_settings;
  create policy "server writes sign-up settings" on public.signup_settings
    for update to runout_server using (true) with check (true);

  drop policy if exists "server adds sign-up settings" on public.signup_settings;
  create policy "server adds sign-up settings" on public.signup_settings
    for insert to runout_server with check (true);
end
$migration$;
