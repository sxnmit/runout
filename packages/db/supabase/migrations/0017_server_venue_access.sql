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
-- Sunny's answer in box 8 of the pool plan (decision log RUNDEC-55, issue
-- #48): Runout reads venue data only through approved functions, so a venue's
-- sales and staff stay private. runout_server is also the login the
-- tournament app (apps/events) connects as, so it gets no table in the venue
-- schema, not even usage on the schema. Everything the venue routes need goes
-- through the small set of functions below, in public:
--   - security definer, owned by whoever runs this file (the tables' owner),
--     with search_path set to '' and every name written out in full;
--   - each one takes the signed-in user the server verified (p_user) and
--     checks, itself, that this user has the venue role the step needs, as
--     0005's policies say: any member for their own role; an owner or a
--     manager to lock the venue, read the currency rule's inputs and change
--     the settings; an owner to read or change other members and invites.
--     A step the caller has no right to raises insufficient_privilege
--     (42501). The server checks first (packages/domain), so that is a bug
--     guard, not an answer people see. It is not a guard against the login
--     itself: the functions trust p_user as passed, and runout_server is
--     also the events app's login, so anyone holding that login could act
--     as any venue member whose user id and venue id they know. Low risk
--     today, since that login can read neither kind of id; a separate venue
--     server login or a signed token checked here would close it (ADR 0006,
--     Slice 5 notes, "Known costs, open"; on Waiting on Sunny);
--   - execute only for runout_server: taken back from public, anon,
--     authenticated and (on Supabase) service_role, so no Data API caller
--     can run them, and the venue schema stays out of the Data API.
-- Only venue access. No function here reads rates, sessions, tables or
-- sales beyond the yes or no the currency rule needs.
--
-- What each function is for (the server calls them in one transaction):
--   server_venue_create          a venue and its first owner (create_venue)
--   server_venue_role            the caller's own role at a venue, no lock
--   server_venue_lock            lock the venue's row (for no key update),
--                                then read it and the caller's role again
--   server_venue_member_role     a member's role (owner)
--   server_venue_owners          how many owners (owner)
--   server_venue_currency_use    any rate, anything open (owner or manager)
--   server_venue_put_settings    write the settings (owner or manager)
--   server_venue_set_role        change a member's role (owner)
--   server_venue_remove_member   remove a member (owner)
--   server_venue_add_invite      add an invite, its token's hash only (owner)
--   server_venue_cancel_invite   delete one of the venue's invites (owner)
--   server_invite_lock           find an invite by its token's hash, lock its
--                                venue, then the invite (anyone signed in)
--   server_invite_accept         join with the invite's role and use it up;
--                                false when already on the staff
--
-- A role check in a write reads venue.staff again in the same transaction,
-- after server_venue_lock, so it sees the role as it is under the lock.
--
-- Revokes first, as 0014 does: whatever runout_server held in the venue
-- schema (an earlier draft of this file granted tables and policies) is
-- taken back, and the draft's policies are dropped, so a re-run converges on
-- exactly these grants. Nothing changes for anon or authenticated:
-- create_venue, create_invite, accept_invite, the policies and their grants
-- stay as they are, so the old path works exactly as before. Revoking those
-- is slice 5's close-out.
--
-- Everything is in one DO block, so it applies all at once or not at all
-- even when run outside a transaction. Not a top-level begin/commit: the
-- staging apply job runs each file in its own transaction with its history
-- row and refuses a file that ends or opens one itself.
--
-- It depends on 0005, 0006 and 0012, and on none of 0007 to 0011 or 0015
-- (open pull requests). Safe to run more than once.

do $migration$
begin
  -- Nothing in the venue schema for the server's login, whatever an earlier run gave it.
  revoke all on all tables in schema venue from runout_server;
  revoke all on all sequences in schema venue from runout_server;
  revoke all on all functions in schema venue from runout_server;
  revoke all on schema venue from runout_server;
  drop policy if exists "server runs venue access" on venue.venues;
  drop policy if exists "server runs venue access" on venue.staff;
  drop policy if exists "server runs venue access" on venue.invites;
  drop policy if exists "server reads rates" on venue.rates;
  drop policy if exists "server reads sessions" on venue.sessions;

  -- The one check every step below makes: p_user has one of p_roles at p_venue.
  -- Called only by the functions below, which run as its owner; nobody else may run it.
  create or replace function venue.server_require_role(p_venue uuid, p_user uuid, p_roles text[])
  returns void
  language plpgsql
  stable
  set search_path = ''
  as $fn$
  begin
    if p_user is null or not exists (
      select 1 from venue.staff s
       where s.venue_id = p_venue and s.user_id = p_user and s.role = any (p_roles)
    ) then
      raise exception 'The caller does not have the venue role this step needs (%).', array_to_string(p_roles, ', ')
        using errcode = 'insufficient_privilege';
    end if;
  end;
  $fn$;

  create or replace function public.server_venue_create(p_user uuid, p_name text, p_timezone text)
  returns table (id uuid, name text, timezone text, currency text, tax_rate_bp integer, day_cutoff_hour integer,
                 peak_days integer[], peak_start_hour integer, peak_end_hour integer)
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  #variable_conflict use_column
  declare
    v_id uuid;
  begin
    if p_user is null then
      raise exception 'A venue needs a signed-in owner.' using errcode = 'insufficient_privilege';
    end if;
    insert into venue.venues (name, timezone) values (p_name, p_timezone) returning venue.venues.id into v_id;
    insert into venue.staff (venue_id, user_id, role) values (v_id, p_user, 'owner');
    return query
      select v.id, v.name, v.timezone, v.currency, v.tax_rate_bp, v.day_cutoff_hour, v.peak_days, v.peak_start_hour, v.peak_end_hour
        from venue.venues v where v.id = v_id;
  end;
  $fn$;

  -- The caller's own role, or null. Only ever their own: it tells nobody about anyone else.
  create or replace function public.server_venue_role(p_venue uuid, p_user uuid)
  returns text
  language sql
  stable
  security definer
  set search_path = ''
  as $fn$
    select s.role from venue.staff s where s.venue_id = p_venue and s.user_id = p_user
  $fn$;

  -- For an owner or a manager: locks the venue's row for no key update (it takes turns with
  -- every other server change and with keep_an_owner's for update, but not with a foreign
  -- key's key share), then reads the venue and the caller's role again in new statements, so
  -- a role changed while this waited counts. For anyone else: no lock and no settings, only
  -- their role (null when not on the staff). No row: the venue does not exist (or was
  -- deleted while this waited).
  create or replace function public.server_venue_lock(p_venue uuid, p_user uuid)
  returns table (id uuid, name text, timezone text, currency text, tax_rate_bp integer, day_cutoff_hour integer,
                 peak_days integer[], peak_start_hour integer, peak_end_hour integer, role text)
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  #variable_conflict use_column
  declare
    v_role text;
  begin
    select s.role into v_role from venue.staff s where s.venue_id = p_venue and s.user_id = p_user;
    if v_role is distinct from 'owner' and v_role is distinct from 'manager' then
      return query select null::uuid, null::text, null::text, null::text, null::integer, null::integer,
                          null::integer[], null::integer, null::integer, v_role;
      return;
    end if;
    perform 1 from venue.venues v where v.id = p_venue for no key update;
    if not found then
      return;
    end if;
    select s.role into v_role from venue.staff s where s.venue_id = p_venue and s.user_id = p_user;
    if v_role is distinct from 'owner' and v_role is distinct from 'manager' then
      return query select null::uuid, null::text, null::text, null::text, null::integer, null::integer,
                          null::integer[], null::integer, null::integer, v_role;
      return;
    end if;
    return query
      select v.id, v.name, v.timezone, v.currency, v.tax_rate_bp, v.day_cutoff_hour, v.peak_days, v.peak_start_hour, v.peak_end_hour, v_role
        from venue.venues v where v.id = p_venue;
  end;
  $fn$;

  create or replace function public.server_venue_member_role(p_venue uuid, p_user uuid, p_member uuid)
  returns text
  language plpgsql
  stable
  security definer
  set search_path = ''
  as $fn$
  declare
    v_role text;
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner']);
    select s.role into v_role from venue.staff s where s.venue_id = p_venue and s.user_id = p_member;
    return v_role;
  end;
  $fn$;

  create or replace function public.server_venue_owners(p_venue uuid, p_user uuid)
  returns integer
  language plpgsql
  stable
  security definer
  set search_path = ''
  as $fn$
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner']);
    return (select count(*)::integer from venue.staff s where s.venue_id = p_venue and s.role = 'owner');
  end;
  $fn$;

  -- Whether the venue has a rate, and a session or tab still open: only the yes or no that
  -- check_venue and keep_open_currency refuse a currency change for, never the rows.
  create or replace function public.server_venue_currency_use(p_venue uuid, p_user uuid)
  returns table (rates boolean, open boolean)
  language plpgsql
  stable
  security definer
  set search_path = ''
  as $fn$
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner', 'manager']);
    return query
      select exists (select 1 from venue.rates r where r.venue_id = p_venue),
             exists (select 1 from venue.sessions s where s.venue_id = p_venue and s.ended_at is null);
  end;
  $fn$;

  -- Writes every settings column venues_change covers, never the id or the creation time.
  -- Peak days come as a JSON array, kept in order. check_venue and keep_open_currency run.
  create or replace function public.server_venue_put_settings(
    p_venue uuid, p_user uuid, p_name text, p_timezone text, p_currency text, p_tax_rate_bp integer,
    p_day_cutoff_hour integer, p_peak_days jsonb, p_peak_start_hour integer, p_peak_end_hour integer)
  returns table (id uuid, name text, timezone text, currency text, tax_rate_bp integer, day_cutoff_hour integer,
                 peak_days integer[], peak_start_hour integer, peak_end_hour integer)
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  #variable_conflict use_column
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner', 'manager']);
    return query
      update venue.venues v
         set name = p_name, timezone = p_timezone, currency = p_currency, tax_rate_bp = p_tax_rate_bp,
             day_cutoff_hour = p_day_cutoff_hour,
             peak_days = array(select d.x::integer from jsonb_array_elements_text(p_peak_days) with ordinality as d(x, n) order by d.n),
             peak_start_hour = p_peak_start_hour, peak_end_hour = p_peak_end_hour
       where v.id = p_venue
      returning v.id, v.name, v.timezone, v.currency, v.tax_rate_bp, v.day_cutoff_hour, v.peak_days, v.peak_start_hour, v.peak_end_hour;
  end;
  $fn$;

  create or replace function public.server_venue_set_role(p_venue uuid, p_user uuid, p_member uuid, p_role text)
  returns boolean
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner']);
    update venue.staff s set role = p_role where s.venue_id = p_venue and s.user_id = p_member;
    return found;
  end;
  $fn$;

  create or replace function public.server_venue_remove_member(p_venue uuid, p_user uuid, p_member uuid)
  returns boolean
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner']);
    delete from venue.staff s where s.venue_id = p_venue and s.user_id = p_member;
    return found;
  end;
  $fn$;

  -- Only the token's hash is ever written, never the token. The inviter is the caller.
  create or replace function public.server_venue_add_invite(p_venue uuid, p_user uuid, p_role text, p_token_hash text, p_expires_at timestamptz)
  returns uuid
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  declare
    v_id uuid;
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner']);
    insert into venue.invites (venue_id, role, token_hash, created_by, expires_at)
    values (p_venue, p_role, p_token_hash, p_user, p_expires_at)
    returning venue.invites.id into v_id;
    return v_id;
  end;
  $fn$;

  create or replace function public.server_venue_cancel_invite(p_venue uuid, p_user uuid, p_invite uuid)
  returns boolean
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner']);
    delete from venue.invites i where i.venue_id = p_venue and i.id = p_invite;
    return found;
  end;
  $fn$;

  -- An invite by its token's hash, for anyone signed in (an invite is a link, as for
  -- accept_invite). Finds its venue without a lock, locks the venue (for no key update),
  -- then the invite (for update), the order every change at a venue locks in, and reads
  -- the invite again with whether the caller is on that venue's staff. No row: no invite
  -- has that hash, or it or its venue was deleted meanwhile.
  create or replace function public.server_invite_lock(p_token_hash text, p_user uuid)
  returns table (id uuid, venue_id uuid, role text, accepted_at timestamptz, expires_at timestamptz, already_staff boolean)
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  #variable_conflict use_column
  declare
    v_venue uuid;
  begin
    if p_user is null then
      raise exception 'Accepting an invite needs a signed-in user.' using errcode = 'insufficient_privilege';
    end if;
    select i.venue_id into v_venue from venue.invites i where i.token_hash = p_token_hash;
    if v_venue is null then
      return;
    end if;
    perform 1 from venue.venues v where v.id = v_venue for no key update;
    return query
      select i.id, i.venue_id, i.role, i.accepted_at, i.expires_at,
             exists (select 1 from venue.staff s where s.venue_id = i.venue_id and s.user_id = p_user)
        from venue.invites i
       where i.token_hash = p_token_hash and i.venue_id = v_venue
         for update of i;
  end;
  $fn$;

  -- Joins the invite's venue with its role and uses the invite up, at p_at (the server's
  -- clock, which judged it). Only an unused, unexpired invite. False, with nothing written,
  -- when the caller is on that venue's staff already (also when an old-path accept_invite
  -- added them at the same moment).
  create or replace function public.server_invite_accept(p_invite uuid, p_user uuid, p_at timestamptz)
  returns boolean
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  declare
    v_venue uuid;
    v_role text;
  begin
    if p_user is null then
      raise exception 'Accepting an invite needs a signed-in user.' using errcode = 'insufficient_privilege';
    end if;
    select i.venue_id, i.role into v_venue, v_role from venue.invites i
     where i.id = p_invite and i.accepted_at is null and i.expires_at > p_at
       for update;
    if not found then
      raise exception 'This invite can not be used.' using errcode = 'insufficient_privilege';
    end if;
    insert into venue.staff (venue_id, user_id, role) values (v_venue, p_user, v_role)
      on conflict (venue_id, user_id) do nothing;
    if not found then
      return false;
    end if;
    update venue.invites i set accepted_at = p_at, accepted_by = p_user where i.id = p_invite;
    return true;
  end;
  $fn$;

  -- Who may run them: runout_server only. Supabase's default grants hand new functions in
  -- public to anon, authenticated and service_role, so each is taken back by name.
  revoke all on function venue.server_require_role(uuid, uuid, text[]) from public, anon, authenticated, runout_server;
  revoke all on function public.server_venue_create(uuid, text, text) from public, anon, authenticated, runout_server;
  revoke all on function public.server_venue_role(uuid, uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_venue_lock(uuid, uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_venue_member_role(uuid, uuid, uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_venue_owners(uuid, uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_venue_currency_use(uuid, uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_venue_put_settings(uuid, uuid, text, text, text, integer, integer, jsonb, integer, integer)
    from public, anon, authenticated, runout_server;
  revoke all on function public.server_venue_set_role(uuid, uuid, uuid, text) from public, anon, authenticated, runout_server;
  revoke all on function public.server_venue_remove_member(uuid, uuid, uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_venue_add_invite(uuid, uuid, text, text, timestamptz) from public, anon, authenticated, runout_server;
  revoke all on function public.server_venue_cancel_invite(uuid, uuid, uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_invite_lock(text, uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_invite_accept(uuid, uuid, timestamptz) from public, anon, authenticated, runout_server;

  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on function venue.server_require_role(uuid, uuid, text[]), public.server_venue_create(uuid, text, text),'
         || ' public.server_venue_role(uuid, uuid), public.server_venue_lock(uuid, uuid),'
         || ' public.server_venue_member_role(uuid, uuid, uuid), public.server_venue_owners(uuid, uuid),'
         || ' public.server_venue_currency_use(uuid, uuid),'
         || ' public.server_venue_put_settings(uuid, uuid, text, text, text, integer, integer, jsonb, integer, integer),'
         || ' public.server_venue_set_role(uuid, uuid, uuid, text), public.server_venue_remove_member(uuid, uuid, uuid),'
         || ' public.server_venue_add_invite(uuid, uuid, text, text, timestamptz), public.server_venue_cancel_invite(uuid, uuid, uuid),'
         || ' public.server_invite_lock(text, uuid), public.server_invite_accept(uuid, uuid, timestamptz) from service_role';
  end if;

  grant execute on function public.server_venue_create(uuid, text, text) to runout_server;
  grant execute on function public.server_venue_role(uuid, uuid) to runout_server;
  grant execute on function public.server_venue_lock(uuid, uuid) to runout_server;
  grant execute on function public.server_venue_member_role(uuid, uuid, uuid) to runout_server;
  grant execute on function public.server_venue_owners(uuid, uuid) to runout_server;
  grant execute on function public.server_venue_currency_use(uuid, uuid) to runout_server;
  grant execute on function public.server_venue_put_settings(uuid, uuid, text, text, text, integer, integer, jsonb, integer, integer) to runout_server;
  grant execute on function public.server_venue_set_role(uuid, uuid, uuid, text) to runout_server;
  grant execute on function public.server_venue_remove_member(uuid, uuid, uuid) to runout_server;
  grant execute on function public.server_venue_add_invite(uuid, uuid, text, text, timestamptz) to runout_server;
  grant execute on function public.server_venue_cancel_invite(uuid, uuid, uuid) to runout_server;
  grant execute on function public.server_invite_lock(text, uuid) to runout_server;
  grant execute on function public.server_invite_accept(uuid, uuid, timestamptz) to runout_server;
end
$migration$;
