-- Venue staff management (Accounts area block 0100-0119, Dec 17): an owner
-- invites someone by email, they accept with a sign-in that has that address,
-- the owner changes their role or removes them. Built on 0005's venue.staff
-- and venue.invites and 0017's server functions, not a second staff model.
--
-- What this adds:
--   venue.invites.email     the address an invite is for, lower case, or null
--                           for an old link-only invite (anyone signed in may
--                           accept those, as before). Nothing here sends mail:
--                           the owner shares the link the server shows once.
--   audit                   every staff and invite change lands in 0100's
--                           audit_log (ids and role names only, never an
--                           email), written by triggers on venue.staff and
--                           venue.invites, so the old Data API path is logged
--                           too. The actor is the server's verified caller
--                           (runout.actor, set for the transaction by the
--                           store) or, on the old path, auth.uid().
--   the venue_staff role    0100's account role follows venue staff: joining
--                           any venue's staff grants it (granted_by null), and
--                           leaving the last venue takes it back, unless an
--                           admin granted it (granted_by set). An account made
--                           after joining gets it when it is made.
--   accepting checks the address   0005's venue.accept_invite (the old
--                           Data API path, open to anyone signed in) and
--                           0017's server_invite_accept refuse an email
--                           invite unless the caller signs in with its
--                           address, so the link alone is not enough.
--   server functions        for runout_server only, each checking the
--                           caller's venue role itself, as 0017's do:
--     server_venue_add_email_invite   an invite for an address (owner); an
--                                     older open invite to the same address is
--                                     replaced; null when someone on the staff
--                                     already signs in with it
--     server_invite_email_check       under the invite lock: the invite's
--                                     address and whether it is the caller's
--     server_invite_peek              an invite by its token's hash, for the
--                                     accept screen: venue name, role, state
--     server_my_venues                the caller's venues and role at each
--     server_venue_staff_list         a venue's staff (any member); names
--                                     from accounts, emails for owners only
--     server_venue_invite_list        a venue's unused invites (owner)
--
-- Everything is in one DO block, so it applies all at once or not at all, and
-- it is safe to run more than once. It depends on 0005, 0012, 0017 and 0100.
-- It replaces 0005's venue.accept_invite and 0017's server_invite_accept (same
-- signatures, so their grants stay).

do $migration$
begin
  -- -------------------------------------------------------------------------
  -- Invites by email
  -- -------------------------------------------------------------------------

  alter table venue.invites add column if not exists email text;
  alter table venue.invites drop constraint if exists invites_email_check;
  alter table venue.invites add constraint invites_email_check
    check (email is null or (email = lower(btrim(email)) and char_length(email) between 3 and 254 and position('@' in email) > 1));
  create index if not exists invites_venue_email on venue.invites (venue_id, email) where accepted_at is null;

  -- -------------------------------------------------------------------------
  -- The audit log learns the venue staff actions
  -- -------------------------------------------------------------------------

  alter table public.audit_log drop constraint if exists audit_log_action_check;
  alter table public.audit_log add constraint audit_log_action_check check (action in (
    'account.created', 'account.updated', 'account.exported', 'account.deleted',
    'consent.changed', 'player.linked', 'player.unlinked',
    'role.granted', 'role.revoked', 'audit.purged', 'account.deletion_unfinished',
    'venue.invited', 'venue.invite_cancelled', 'venue.joined', 'venue.role_changed', 'venue.left'
  ));

  -- The acting user: the server's verified caller for this transaction, else the Data API's.
  create or replace function venue.staff_actor()
  returns uuid
  language plpgsql
  stable
  set search_path = ''
  as $fn$
  declare
    v_actor text := pg_catalog.current_setting('runout.actor', true);
  begin
    if v_actor is not null and v_actor <> '' then
      return v_actor::uuid;
    end if;
    return auth.uid();
  end;
  $fn$;

  -- The venue_staff account role, made to follow venue.staff for one user.
  create or replace function venue.sync_staff_role(p_user uuid, p_actor uuid)
  returns void
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  declare
    v_on_staff boolean := exists (select 1 from venue.staff s where s.user_id = p_user);
  begin
    if v_on_staff then
      if exists (select 1 from public.accounts a where a.user_id = p_user)
         and not exists (select 1 from public.account_roles r where r.user_id = p_user and r.role = 'venue_staff') then
        insert into public.account_roles (user_id, role, granted_by) values (p_user, 'venue_staff', null) on conflict do nothing;
        perform public.account_audit(p_actor, p_user, 'role.granted', jsonb_build_object('role', 'venue_staff', 'reason', 'venue'));
      end if;
    else
      delete from public.account_roles r where r.user_id = p_user and r.role = 'venue_staff' and r.granted_by is null;
      if found then
        perform public.account_audit(p_actor, p_user, 'role.revoked', jsonb_build_object('role', 'venue_staff', 'reason', 'venue'));
      end if;
    end if;
  end;
  $fn$;

  create or replace function venue.staff_changed()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  declare
    v_actor uuid := venue.staff_actor();
  begin
    if tg_op = 'INSERT' then
      perform public.account_audit(v_actor, new.user_id, 'venue.joined', jsonb_build_object('venueId', new.venue_id, 'role', new.role));
      perform venue.sync_staff_role(new.user_id, v_actor);
      return new;
    elsif tg_op = 'UPDATE' then
      if new.role is distinct from old.role then
        perform public.account_audit(v_actor, new.user_id, 'venue.role_changed',
          jsonb_build_object('venueId', new.venue_id, 'from', old.role, 'role', new.role));
      end if;
      return new;
    else
      perform public.account_audit(v_actor, old.user_id, 'venue.left', jsonb_build_object('venueId', old.venue_id, 'role', old.role));
      perform venue.sync_staff_role(old.user_id, v_actor);
      return old;
    end if;
  end;
  $fn$;

  drop trigger if exists staff_changed on venue.staff;
  create trigger staff_changed after insert or update of role or delete on venue.staff
    for each row execute function venue.staff_changed();

  create or replace function venue.invite_changed()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  begin
    if tg_op = 'INSERT' then
      perform public.account_audit(venue.staff_actor(), null, 'venue.invited',
        jsonb_build_object('venueId', new.venue_id, 'inviteId', new.id, 'role', new.role, 'byEmail', new.email is not null));
      return new;
    end if;
    -- A used invite's row going (with its venue, or tidied up) is not a cancel.
    if old.accepted_at is null then
      perform public.account_audit(venue.staff_actor(), null, 'venue.invite_cancelled',
        jsonb_build_object('venueId', old.venue_id, 'inviteId', old.id, 'role', old.role));
    end if;
    return old;
  end;
  $fn$;

  drop trigger if exists invite_changed on venue.invites;
  create trigger invite_changed after insert or delete on venue.invites
    for each row execute function venue.invite_changed();

  -- An account made after its owner joined a venue's staff gets venue_staff then.
  create or replace function public.account_joined_venues()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  begin
    perform venue.sync_staff_role(new.user_id, new.user_id);
    return new;
  end;
  $fn$;

  drop trigger if exists account_joined_venues on public.accounts;
  create trigger account_joined_venues after insert on public.accounts
    for each row execute function public.account_joined_venues();

  -- Staff who joined before this file have their role now (once; a re-run finds nothing to do).
  perform venue.sync_staff_role(s.user_id, null) from (select distinct user_id from venue.staff) s;

  -- -------------------------------------------------------------------------
  -- What the server calls (as runout_server)
  -- -------------------------------------------------------------------------

  -- A user's sign-in address, lower case, or null (to_jsonb: a stand-in auth.users may have no email column).
  create or replace function venue.user_email(p_user uuid)
  returns text
  language sql
  stable
  security definer
  set search_path = ''
  as $fn$
    select lower(btrim(pg_catalog.to_jsonb(u) ->> 'email')) from auth.users u where u.id = p_user
  $fn$;

  -- An invite for one address (owner), under the venue's lock (the server took it). An open
  -- invite to the same address is replaced, so the newest link is the one that works. Null,
  -- with nothing written, when someone on the staff already signs in with that address.
  create or replace function public.server_venue_add_email_invite(
    p_venue uuid, p_user uuid, p_role text, p_email text, p_token_hash text, p_expires_at timestamptz)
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
    if exists (select 1 from venue.staff s where s.venue_id = p_venue and venue.user_email(s.user_id) = p_email) then
      return null;
    end if;
    delete from venue.invites i where i.venue_id = p_venue and i.email = p_email and i.accepted_at is null;
    insert into venue.invites (venue_id, role, email, token_hash, created_by, expires_at)
    values (p_venue, p_role, p_email, p_token_hash, p_user, p_expires_at)
    returning venue.invites.id into v_id;
    return v_id;
  end;
  $fn$;

  -- Under server_invite_lock's locks: the invite's address (null: a link-only invite) and
  -- whether the caller signs in with it.
  create or replace function public.server_invite_email_check(p_invite uuid, p_user uuid)
  returns table (email text, matches boolean)
  language plpgsql
  stable
  security definer
  set search_path = ''
  as $fn$
  #variable_conflict use_column
  begin
    if p_user is null then
      raise exception 'Accepting an invite needs a signed-in user.' using errcode = 'insufficient_privilege';
    end if;
    return query
      select i.email, (i.email is null or i.email = venue.user_email(p_user))
        from venue.invites i where i.id = p_invite;
  end;
  $fn$;

  -- -------------------------------------------------------------------------
  -- Accepting an email invite needs a sign-in with its address, on both paths
  -- -------------------------------------------------------------------------

  -- 0005's old path, in its order of refusals (domain inviteRefusal): not valid, used,
  -- expired, sent to another address, already on the staff. Its grant to authenticated stays.
  create or replace function venue.accept_invite(token text)
  returns uuid
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  declare
    v_user uuid := auth.uid();
    v_invite venue.invites;
  begin
    if v_user is null then
      raise exception 'Sign in to accept an invite.';
    end if;
    select * into v_invite from venue.invites i
     where i.token_hash = encode(sha256(convert_to(coalesce(accept_invite.token, ''), 'UTF8')), 'hex')
     for update;
    if not found then
      raise exception 'This invite link is not valid. Ask the venue for a new one.';
    end if;
    if v_invite.accepted_at is not null then
      raise exception 'This invite has already been used. Ask the venue for a new one.';
    end if;
    if v_invite.expires_at <= now() then
      raise exception 'This invite has expired. Ask the venue for a new one.';
    end if;
    if v_invite.email is not null and v_invite.email is distinct from venue.user_email(v_user) then
      raise exception 'This invite was sent to a different email address. Sign in with the address it was sent to.';
    end if;
    if exists (select 1 from venue.staff s where s.venue_id = v_invite.venue_id and s.user_id = v_user) then
      raise exception 'You are already on this venue''s staff.';
    end if;
    insert into venue.staff (venue_id, user_id, role) values (v_invite.venue_id, v_user, v_invite.role);
    update venue.invites set accepted_at = now(), accepted_by = v_user where id = v_invite.id;
    return v_invite.venue_id;
  end;
  $fn$;

  -- 0017's server path checks the address again itself, not only through the store's
  -- server_invite_email_check. Its grant to runout_server stays.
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
    v_email text;
  begin
    if p_user is null then
      raise exception 'Accepting an invite needs a signed-in user.' using errcode = 'insufficient_privilege';
    end if;
    select i.venue_id, i.role, i.email into v_venue, v_role, v_email from venue.invites i
     where i.id = p_invite and i.accepted_at is null and i.expires_at > p_at
       for update;
    if not found then
      raise exception 'This invite can not be used.' using errcode = 'insufficient_privilege';
    end if;
    if v_email is not null and v_email is distinct from venue.user_email(p_user) then
      raise exception 'This invite was sent to a different email address.' using errcode = 'insufficient_privilege';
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

  -- An invite by its token's hash, for the accept screen, without a lock: its venue's name,
  -- the role, when it was used and expires, whether it is by email and matches the caller,
  -- and whether the caller is on that venue's staff. No row: no invite has that hash.
  create or replace function public.server_invite_peek(p_token_hash text, p_user uuid)
  returns table (venue_name text, role text, accepted_at timestamptz, expires_at timestamptz,
                 by_email boolean, email_matches boolean, already_staff boolean)
  language plpgsql
  stable
  security definer
  set search_path = ''
  as $fn$
  #variable_conflict use_column
  begin
    if p_user is null then
      raise exception 'Reading an invite needs a signed-in user.' using errcode = 'insufficient_privilege';
    end if;
    return query
      select v.name, i.role, i.accepted_at, i.expires_at, i.email is not null,
             (i.email is null or i.email = venue.user_email(p_user)),
             exists (select 1 from venue.staff s where s.venue_id = i.venue_id and s.user_id = p_user)
        from venue.invites i join venue.venues v on v.id = i.venue_id
       where i.token_hash = p_token_hash;
  end;
  $fn$;

  -- The caller's venues, with their role at each, by name.
  create or replace function public.server_my_venues(p_user uuid)
  returns table (venue_id uuid, name text, role text)
  language sql
  stable
  security definer
  set search_path = ''
  as $fn$
    select v.id, v.name, s.role
      from venue.staff s join venue.venues v on v.id = s.venue_id
     where s.user_id = p_user
     order by v.name, v.id
  $fn$;

  -- A venue's staff, for any member: role, name from their account (null: no account yet),
  -- when they joined, and their sign-in email for an owner only.
  create or replace function public.server_venue_staff_list(p_venue uuid, p_user uuid)
  returns table (user_id uuid, role text, display_name text, email text, joined_at timestamptz)
  language plpgsql
  stable
  security definer
  set search_path = ''
  as $fn$
  #variable_conflict use_column
  declare
    v_owner boolean;
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner', 'manager', 'staff']);
    v_owner := exists (select 1 from venue.staff s where s.venue_id = p_venue and s.user_id = p_user and s.role = 'owner');
    return query
      select s.user_id, s.role, a.display_name, case when v_owner then venue.user_email(s.user_id) end, s.created_at
        from venue.staff s left join public.accounts a on a.user_id = s.user_id
       where s.venue_id = p_venue
       order by case s.role when 'owner' then 0 when 'manager' then 1 else 2 end, s.created_at, s.user_id;
  end;
  $fn$;

  -- A venue's unused invites (owner), newest first, expired ones included so they can be cleared.
  create or replace function public.server_venue_invite_list(p_venue uuid, p_user uuid)
  returns table (id uuid, role text, email text, created_at timestamptz, expires_at timestamptz)
  language plpgsql
  stable
  security definer
  set search_path = ''
  as $fn$
  #variable_conflict use_column
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner']);
    return query
      select i.id, i.role, i.email, i.created_at, i.expires_at
        from venue.invites i
       where i.venue_id = p_venue and i.accepted_at is null
       order by i.created_at desc, i.id;
  end;
  $fn$;

  -- Who may run them: runout_server only (Supabase hands new functions to anon,
  -- authenticated and service_role by default, so each is taken back by name).
  revoke all on function venue.staff_actor() from public, anon, authenticated, runout_server;
  revoke all on function venue.sync_staff_role(uuid, uuid) from public, anon, authenticated, runout_server;
  revoke all on function venue.staff_changed() from public, anon, authenticated, runout_server;
  revoke all on function venue.invite_changed() from public, anon, authenticated, runout_server;
  revoke all on function venue.user_email(uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.account_joined_venues() from public, anon, authenticated, runout_server;
  revoke all on function public.server_venue_add_email_invite(uuid, uuid, text, text, text, timestamptz) from public, anon, authenticated, runout_server;
  revoke all on function public.server_invite_email_check(uuid, uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_invite_peek(text, uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_my_venues(uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_venue_staff_list(uuid, uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_venue_invite_list(uuid, uuid) from public, anon, authenticated, runout_server;
  -- The two accept paths keep exactly the grants 0005 and 0017 gave them.
  revoke all on function venue.accept_invite(text) from public, anon, authenticated;
  revoke all on function public.server_invite_accept(uuid, uuid, timestamptz) from public, anon, authenticated, runout_server;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on function venue.staff_actor() from service_role';
    execute 'revoke all on function venue.sync_staff_role(uuid, uuid) from service_role';
    execute 'revoke all on function venue.user_email(uuid) from service_role';
    execute 'revoke all on function public.account_joined_venues() from service_role';
    execute 'revoke all on function public.server_venue_add_email_invite(uuid, uuid, text, text, text, timestamptz) from service_role';
    execute 'revoke all on function public.server_invite_email_check(uuid, uuid) from service_role';
    execute 'revoke all on function public.server_invite_peek(text, uuid) from service_role';
    execute 'revoke all on function public.server_my_venues(uuid) from service_role';
    execute 'revoke all on function public.server_venue_staff_list(uuid, uuid) from service_role';
    execute 'revoke all on function public.server_venue_invite_list(uuid, uuid) from service_role';
    execute 'revoke all on function public.server_invite_accept(uuid, uuid, timestamptz) from service_role';
  end if;
  grant execute on function public.server_venue_add_email_invite(uuid, uuid, text, text, text, timestamptz) to runout_server;
  grant execute on function public.server_invite_email_check(uuid, uuid) to runout_server;
  grant execute on function public.server_invite_peek(text, uuid) to runout_server;
  grant execute on function public.server_my_venues(uuid) to runout_server;
  grant execute on function public.server_venue_staff_list(uuid, uuid) to runout_server;
  grant execute on function public.server_venue_invite_list(uuid, uuid) to runout_server;
  grant execute on function venue.accept_invite(text) to authenticated;
  grant execute on function public.server_invite_accept(uuid, uuid, timestamptz) to runout_server;
end
$migration$;
