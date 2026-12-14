-- Logic migration slice 5 (docs/decisions/0006-logic-in-repo.md, "Slice 5
-- notes"): venue access can go through our own server routes (creating a
-- venue, changing its settings, inviting staff, accepting an invite, changing
-- a role, removing staff, cancelling an invite) instead of create_venue,
-- create_invite, accept_invite and the direct writes `authenticated` makes to
-- venue.venues, venue.staff and venue.invites. The rules live in TypeScript
-- (packages/domain/src/venue-access.ts); the database locks, reads and writes
-- what the server decided. The keep_an_owner, check_venue and
-- keep_open_currency triggers stay as the database's guards.
--
-- This script only adds grants and policies for runout_server (0012). It
-- changes no row and revokes nothing: create_venue, create_invite,
-- accept_invite, the policies and every grant `authenticated` holds stay as
-- they are, so the old path works exactly as before. Revoking them is slice
-- 5's close-out.
--
-- What the server gets, and why:
--   - usage on schema venue.
--   - venue.venues: select; insert of (name, timezone), as create_venue
--     writes them (the rest take their defaults); update of the settings
--     columns venues_change lets a manager change, never the id, the creation
--     time or the venue's existence (no delete). Every change locks the
--     venue's row first (select ... for no key update, which needs an update
--     privilege), so changes at one venue take turns with each other and
--     with keep_an_owner's lock.
--   - venue.staff: select; insert of (venue_id, user_id, role) for a new
--     venue's owner and an accepted invite; update of role only; delete, to
--     remove someone. Never moves a member to another venue or user.
--   - venue.invites: select; insert of (venue_id, role, token_hash,
--     created_by, expires_at); update of (accepted_at, accepted_by) only, to
--     use an invite up (and so it can be locked); delete, to cancel one.
--     Only the token's hash is ever written, never the token.
--   - venue.rates and venue.sessions: select only. Before a currency change
--     the server checks there are no rates and nothing open, as check_venue
--     and keep_open_currency do. keep_open_currency runs as the caller
--     (security invoker), so without a select grant and a policy for
--     runout_server it would fail, or, worse, with a grant but no policy see
--     no sessions and let the currency change while a tab is open.
--   - auth.users: nothing. The foreign keys from staff and invites to
--     auth.users are checked by Postgres as the referenced table's owner, so
--     the server needs no access to Supabase's users table.
--   - Policies for runout_server only, so row security still applies to it.
--     No policy for anon or authenticated: what they may do is unchanged.
--
-- Everything is in one DO block, so it applies all at once or not at all
-- even when run outside a transaction. Not a top-level begin/commit: the
-- staging apply job runs each file in its own transaction with its history
-- row and refuses a file that ends or opens one itself. Grants are only
-- added and policies dropped and made again by name, so running it again
-- changes nothing.
--
-- It depends on 0005, 0006 and 0012, and on none of 0007 to 0011 or 0015
-- (open pull requests). Safe to run more than once.

do $migration$
begin
  grant usage on schema venue to runout_server;

  grant select on venue.venues to runout_server;
  grant insert (name, timezone) on venue.venues to runout_server;
  grant update (name, timezone, currency, tax_rate_bp, day_cutoff_hour, peak_days, peak_start_hour, peak_end_hour)
    on venue.venues to runout_server;

  grant select, delete on venue.staff to runout_server;
  grant insert (venue_id, user_id, role) on venue.staff to runout_server;
  grant update (role) on venue.staff to runout_server;

  grant select, delete on venue.invites to runout_server;
  grant insert (venue_id, role, token_hash, created_by, expires_at) on venue.invites to runout_server;
  grant update (accepted_at, accepted_by) on venue.invites to runout_server;

  grant select on venue.rates, venue.sessions to runout_server;

  drop policy if exists "server runs venue access" on venue.venues;
  create policy "server runs venue access" on venue.venues
    for all to runout_server using (true) with check (true);

  drop policy if exists "server runs venue access" on venue.staff;
  create policy "server runs venue access" on venue.staff
    for all to runout_server using (true) with check (true);

  drop policy if exists "server runs venue access" on venue.invites;
  create policy "server runs venue access" on venue.invites
    for all to runout_server using (true) with check (true);

  drop policy if exists "server reads rates" on venue.rates;
  create policy "server reads rates" on venue.rates
    for select to runout_server using (true);

  drop policy if exists "server reads sessions" on venue.sessions;
  create policy "server reads sessions" on venue.sessions
    for select to runout_server using (true);
end
$migration$;
