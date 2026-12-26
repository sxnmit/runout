-- A league's hall (league.leagues.venue_id), set in the app (decision log,
-- 2026-12-24 21:55 UTC). Until now nothing but seeds set it, so leagues made in
-- the app never showed in "Leagues near you" (0227). Numbered 0228, the next
-- free number after 0227.
--
-- The rules, like a hall page's link to a venue account (0191 to 0193):
--   - the league's operator (the server checks the operator key) sets it, only
--     to a place they own or staff: a hall page they own (with the venue_staff
--     account role, as 0190's venue_may_change), a hall page linked to a venue
--     account they are on the staff of, or such a venue account with no hall
--     page yet. The picker lists exactly these (server_league_hall_choices), and
--     the set checks the same list, so the two can't disagree;
--   - a Runout admin (account_is_admin) may set any hall page or venue account;
--   - the operator may clear it (the key is enough);
--   - the hall's owner may clear a wrong link without the key: an owner of the
--     hall page it points at (or of the page linked to the venue account it
--     points at), or an owner on that venue account's staff; an admin may too.
-- Every set and every clear is written to the audit log ('league.hall_set',
-- 'league.hall_cleared'; actor, detail: leagueId, venueId, from, by). An
-- operator's clear carries the signed-in user if there is one, else no actor.
--
-- Why a migration: runout_server can't read hall pages, their owners or venue
-- staff (0017, 0190), and the audit log's action check needs the two new
-- actions. So the checks are security definer functions granted to
-- runout_server alone, and runout_server loses its plain update of
-- league.leagues.venue_id (0120's column grant) and its insert on
-- league.leagues becomes an insert of the name only, so only these functions
-- can give a league a hall.
--
-- Safe to run more than once. Depends on 0005, 0100, 0102, 0120, 0190, 0191 and
-- 0193 (whose action list this one copies and extends). A re-run of 0120 gives
-- back the plain update of venue_id and the table insert; re-run this file
-- after it.
--
-- To take it back: drop the four server_league_hall* functions and the two
-- helpers, grant update (venue_id) and insert on league.leagues to
-- runout_server again, delete the audit rows with the two new actions, then
-- re-run 0193's two constraint lines.

do $migration$
begin
  -- The audit log learns the two league hall actions (0193's list plus two).
  alter table public.audit_log drop constraint if exists audit_log_action_check;
  alter table public.audit_log add constraint audit_log_action_check check (action in (
    'account.created', 'account.updated', 'account.exported', 'account.deleted',
    'consent.changed', 'player.linked', 'player.unlinked',
    'role.granted', 'role.revoked', 'audit.purged', 'account.deletion_unfinished',
    'venue.invited', 'venue.invite_cancelled', 'venue.joined', 'venue.role_changed', 'venue.left',
    'venue.profile_unlinked',
    'league.hall_set', 'league.hall_cleared'
  ));

  -- Only these functions change a league's hall: runout_server loses the plain
  -- update of venue_id, and its insert on league.leagues becomes an insert of
  -- the name alone (all the app's store writes), so a new league can't start
  -- with a hall either.
  revoke update (venue_id) on league.leagues from runout_server;
  revoke insert on league.leagues from runout_server;
  grant insert (name) on league.leagues to runout_server;

  -- The places p_user may make a league's hall: hall pages they own (with the
  -- venue_staff role) or whose venue account they staff, then venue accounts
  -- they staff that no hall page links to. listed: the place shows in
  -- "Leagues near you" (a hall page that isn't hidden).
  create or replace function public.league_hall_choice_rows(p_user uuid)
  returns table (id uuid, kind text, name text, city text, listed boolean)
  language sql
  stable
  security definer
  set search_path = ''
  as $fn$
    select p.id, 'hall'::text, p.name, p.city, not p.hidden
      from public.venue_profiles p
     where (exists (select 1 from public.venue_profile_owners o where o.venue_id = p.id and o.user_id = p_user)
            and exists (select 1 from public.account_roles r where r.user_id = p_user and r.role = 'venue_staff'))
        or (p.venue_id is not null and exists (select 1 from venue.staff s where s.venue_id = p.venue_id and s.user_id = p_user))
    union all
    select w.id, 'venue'::text, w.name, null::text, false
      from venue.venues w
     where exists (select 1 from venue.staff s where s.venue_id = w.id and s.user_id = p_user)
       and not exists (select 1 from public.venue_profiles p where p.venue_id = w.id)
  $fn$;

  -- What the operator sees of a hall id: a hall page, or a venue account (with
  -- the hall page linked to it, if any, since that is what the finder shows).
  -- missing: the id points at nothing any more.
  create or replace function public.league_hall_json(p_id uuid)
  returns jsonb
  language sql
  stable
  security definer
  set search_path = ''
  as $fn$
    select case
      when p_id is null then null
      when exists (select 1 from public.venue_profiles p where p.id = p_id) then
        (select jsonb_build_object('id', p.id, 'kind', 'hall', 'name', p.name, 'city', p.city, 'listed', not p.hidden, 'missing', false)
           from public.venue_profiles p where p.id = p_id)
      when exists (select 1 from venue.venues w where w.id = p_id) then
        (select jsonb_build_object('id', w.id, 'kind', 'venue', 'name', coalesce(p.name, w.name), 'city', p.city,
                                   'listed', coalesce(not p.hidden, false), 'missing', false)
           from venue.venues w left join public.venue_profiles p on p.venue_id = w.id
          where w.id = p_id
          order by p.id
          limit 1)
      else jsonb_build_object('id', p_id, 'kind', null, 'name', null, 'city', null, 'listed', false, 'missing', true)
    end
  $fn$;

  -- The picker's list for the signed-in user, by name.
  create or replace function public.server_league_hall_choices(p_user uuid)
  returns jsonb
  language sql
  stable
  security definer
  set search_path = ''
  as $fn$
    select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'name', c.name, 'city', c.city, 'listed', c.listed)
                              order by lower(c.name), c.id), '[]'::jsonb)
      from public.league_hall_choice_rows(p_user) c
  $fn$;

  -- A league's hall as its operator sees it (the server checked the key):
  -- { hall: null } or { hall: <league_hall_json> }; { status: 'no-league' }.
  create or replace function public.server_league_hall(p_league uuid)
  returns jsonb
  language sql
  stable
  security definer
  set search_path = ''
  as $fn$
    select coalesce(
      (select jsonb_build_object('status', 'ok', 'hall', public.league_hall_json(l.venue_id)) from league.leagues l where l.id = p_league),
      jsonb_build_object('status', 'no-league'))
  $fn$;

  -- Set a league's hall (the server checked the operator key). Statuses: set,
  -- no-league, archived, not-yours (not a place p_user owns or staffs; also for
  -- an id that is no place at all, so the answer says nothing about other
  -- halls), no-venue (an admin's id that is no place).
  create or replace function public.server_league_hall_set(p_user uuid, p_league uuid, p_venue uuid)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  declare
    v_old uuid;
    v_archived boolean;
    v_by text;
  begin
    select l.venue_id, l.archived_at is not null into v_old, v_archived from league.leagues l where l.id = p_league for update;
    if not found then
      return jsonb_build_object('status', 'no-league');
    end if;
    if v_archived then
      return jsonb_build_object('status', 'archived');
    end if;
    if p_user is not null and exists (select 1 from public.league_hall_choice_rows(p_user) c where c.id = p_venue) then
      v_by := 'staff';
    elsif p_user is not null and public.account_is_admin(p_user) then
      if not exists (select 1 from public.venue_profiles p where p.id = p_venue)
         and not exists (select 1 from venue.venues w where w.id = p_venue) then
        return jsonb_build_object('status', 'no-venue');
      end if;
      v_by := 'admin';
    else
      return jsonb_build_object('status', 'not-yours');
    end if;
    if v_old is not distinct from p_venue then
      return jsonb_build_object('status', 'set', 'hall', public.league_hall_json(p_venue));
    end if;
    update league.leagues set venue_id = p_venue where id = p_league;
    perform public.account_audit(p_user, null, 'league.hall_set',
      jsonb_build_object('leagueId', p_league, 'venueId', p_venue, 'from', v_old, 'by', v_by));
    return jsonb_build_object('status', 'set', 'hall', public.league_hall_json(p_venue));
  end
  $fn$;

  -- Clear a league's hall. p_operator: the server checked the operator key
  -- (p_user is then the signed-in user or null). Without it, p_user must own
  -- the hall the league points at, or be an admin. Statuses: cleared (also
  -- when there was none), no-league, not-yours.
  create or replace function public.server_league_hall_clear(p_user uuid, p_league uuid, p_operator boolean)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  declare
    v_old uuid;
    v_by text;
  begin
    select l.venue_id into v_old from league.leagues l where l.id = p_league for update;
    if not found then
      return jsonb_build_object('status', 'no-league');
    end if;
    if p_operator then
      v_by := 'operator';
    elsif p_user is null then
      return jsonb_build_object('status', 'not-yours');
    elsif v_old is not null and (
            exists (select 1 from public.venue_profiles p join public.venue_profile_owners o on o.venue_id = p.id
                     where o.user_id = p_user and (p.id = v_old or p.venue_id = v_old))
            or exists (select 1 from venue.staff s
                        where s.user_id = p_user and s.role = 'owner'
                          and (s.venue_id = v_old or s.venue_id in (select p.venue_id from public.venue_profiles p where p.id = v_old)))) then
      v_by := 'hall-owner';
    elsif public.account_is_admin(p_user) then
      v_by := 'admin';
    else
      return jsonb_build_object('status', 'not-yours');
    end if;
    if v_old is null then
      return jsonb_build_object('status', 'cleared');
    end if;
    update league.leagues set venue_id = null where id = p_league;
    perform public.account_audit(p_user, null, 'league.hall_cleared',
      jsonb_build_object('leagueId', p_league, 'venueId', v_old, 'by', v_by));
    return jsonb_build_object('status', 'cleared');
  end
  $fn$;

  revoke all on function public.league_hall_choice_rows(uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.league_hall_json(uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_league_hall_choices(uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_league_hall(uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_league_hall_set(uuid, uuid, uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_league_hall_clear(uuid, uuid, boolean) from public, anon, authenticated, runout_server;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.league_hall_choice_rows(uuid) from service_role';
    execute 'revoke all on function public.league_hall_json(uuid) from service_role';
    execute 'revoke all on function public.server_league_hall_choices(uuid) from service_role';
    execute 'revoke all on function public.server_league_hall(uuid) from service_role';
    execute 'revoke all on function public.server_league_hall_set(uuid, uuid, uuid) from service_role';
    execute 'revoke all on function public.server_league_hall_clear(uuid, uuid, boolean) from service_role';
  end if;
  grant execute on function public.server_league_hall_choices(uuid) to runout_server;
  grant execute on function public.server_league_hall(uuid) to runout_server;
  grant execute on function public.server_league_hall_set(uuid, uuid, uuid) to runout_server;
  grant execute on function public.server_league_hall_clear(uuid, uuid, boolean) to runout_server;
end
$migration$;
