-- A sign-up through the server's route (POST /api/v1/events/:id/signups,
-- logic migration slice 3B) gets the same private code as one through
-- sign_up (0011_signup_codes.sql): the player's link to see and cancel their
-- own sign-up. Without this, a sign-up on a deployment where the route is on
-- (runout-dev since Dec 16) had no private link and no cancel.
--
-- The code rules are 0011's, unchanged:
--   - made by the database, from gen_random_uuid() as 32 hex characters
--     (122 random bits). The server never makes one;
--   - only its sha256 is stored, in signup_codes, one row per sign-up;
--   - a new place on the list gets a new code, and the old one stops working
--     (0011's forget_old_signup_code trigger, then the upsert below);
--   - a phone already on the list gets none (the route answers "listed" and
--     never asks), and a director's Restore keeps the code it had.
--
-- What runout_server gets: execute on server_signup_code, and nothing on
-- signup_codes itself. The function is security definer, owned by whoever
-- runs this file (the table's owner), with search_path set to '' and every
-- name written out in full, as 0017 does for venue access. It gives a code
-- only for a sign-up written in the caller's own transaction: the row's xmin
-- is this transaction's id, which a row written by any other transaction
-- never has. So the route can hand a code only to the sign-up it just made
-- or brought back. That guards against the server's own bugs, not against
-- the login itself: runout_server may update any registration (0014), and a
-- row it updates in its own transaction passes this check too, so a holder
-- of that login could give anyone a new code and end their old link. It
-- could already withdraw anyone the same way, so this adds little; a
-- separate login or a signed token would close both. Anything else raises
-- insufficient_privilege (42501); the route never asks for anything else, so
-- that is a bug guard, not an answer people see.
--
-- The code goes back to the route in the function's answer and from there
-- to the player, as sign_up's does. Nothing here logs it.
--
-- Revokes first, as 0014 and 0017 do, then grants exactly this. Nothing
-- changes for anon or authenticated: sign_up, my_signup and cancel_signup
-- keep their grants. Everything is in one DO block, so it applies all at
-- once or not at all. Not a top-level begin/commit: the staging apply job
-- runs each file in its own transaction with its history row.
--
-- It takes no lock on any table (it only adds a function and its grants), so,
-- unlike 0011, it needs no lock first to be safe while sign-ups come in.
--
-- It depends on 0011 (signup_codes and its trigger) and 0012
-- (runout_server), and not on 0017 (an open pull request). Safe to run more
-- than once.

do $migration$
begin
  create or replace function public.server_signup_code(p_registration_id uuid)
  returns text
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  declare
    v_code text;
  begin
    if not exists (
      select 1
        from public.registrations r
       where r.id = p_registration_id
         and r.source = 'signup'
         and r.status in ('confirmed', 'waitlisted')
         and r.xmin = pg_catalog.pg_current_xact_id()::xid
    ) then
      raise exception 'a code is given only to a sign-up made in this transaction'
        using errcode = 'insufficient_privilege';
    end if;
    v_code := pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', '');
    insert into public.signup_codes (registration_id, code_hash)
    values (p_registration_id, pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_code, 'UTF8')), 'hex'))
    on conflict (registration_id) do update set code_hash = excluded.code_hash, created_at = pg_catalog.now();
    return v_code;
  end;
  $fn$;

  -- Who may run it: runout_server only. Supabase's default grants hand new functions in
  -- public to anon, authenticated and service_role, so each is taken back by name.
  revoke all on function public.server_signup_code(uuid) from public, anon, authenticated, runout_server;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.server_signup_code(uuid) from service_role';
  end if;
  grant execute on function public.server_signup_code(uuid) to runout_server;
end
$migration$;
