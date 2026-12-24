-- POS4 follow-up (PR 360, the lead's decision of Dec 24 in decisions.md,
-- "venue delete when POS money records exist"): a venue that has money
-- records is archived when it is deleted, not deleted, so the records stay and
-- the delete never fails with a raw database error.
--
-- In its own file, not in 0223: 0223's own test (packages/db/tests/
-- venue-ledger-server.test.ts, "0223 adds only") holds that 0223 changes no
-- column, trigger or policy of the venue tables that were there before it and
-- replaces no function, and this file has to do both.
--
-- What a delete of a venue does now (0005's old path, `delete from
-- venue.venues` by an owner, or anyone with the table's rights):
--   no money records    deletes it as before, with everything that goes with it.
--   money records       (any row in venue.payments, venue.ledger_entries or
--                       venue.empty_tab_closes for it: a cash payment, its
--                       rounding row, a $0 close) archives it instead, in the
--                       same statement: archived_at is stamped, and everything
--                       a delete would take away goes, except the money
--                       records and the rows they stand on (the tabs and table
--                       time in venue.sessions, the tables, rates, menu items
--                       and order lines). So, as after a delete:
--                         its staff and invites go: nobody can open it, list
--                           it or work in it (every policy and every server
--                           function asks venue.staff), and a sole owner can
--                           then delete their account;
--                         its membership plans go (refused, as a delete is,
--                           while a membership still runs), and so do its event
--                           links (public.event_venues) and its rated matches;
--                         a hall page linked to it (public.venue_profiles) is
--                           unlinked, as on delete (on delete set null).
--                       A second delete of an archived venue keeps it as it is.
-- An archived venue is closed for good: no new staff, invites, tables, rates
-- or tabs and table time, and nothing about it changes (venue.refuse_archived
-- below), except the links to people and events that their deletes clear
-- (who opened or closed a tab, who made or used an invite, a deleted rate or
-- event). Its money records stay as written: 0223 keeps them read-only, and a
-- person's account delete clears only who took a payment or closed a $0 tab
-- (0223's on delete set null). The venue's name is no longer answered to the
-- public (server_rankings_venue and server_memberships_venue below).
-- How long archived records are kept and who may export them is Sunny's call
-- (decisions.md); nothing here deletes them.
--
-- Changes to what was there: venue.venues gets archived_at (null while the
-- venue is open, as 0120's league.leagues.archived_at); 0005's
-- venue.keep_an_owner leaves an archived venue alone (it has no staff left to
-- keep an owner among); 0140's server_rankings_venue and 0180's
-- server_memberships_venue answer nothing for an archived venue. Same
-- signatures, so their grants stay; they are given again below anyway. No
-- existing row is changed. Nothing changes for anon or authenticated: the new
-- column is the table owner's to set (authenticated may update only the
-- columns 0005 names).
--
-- Every new function is plpgsql (bodies are checked when they run, so the
-- POS tests that build a database without 0221, 0222 or 0223 still build),
-- security definer where it writes past the caller's rights, search_path '',
-- and its owner's alone. One DO block, so it applies all at once or not at
-- all; no begin/commit of its own. Safe to run more than once.
--
-- Depends on 0005, 0006, 0102, 0140, 0180, 0181, 0191 and 0223.

do $migration$
begin
  alter table venue.venues add column if not exists archived_at timestamptz;

  -- ---------------------------------------------------------------------------
  -- Money records, and the archive in place of a delete
  -- ---------------------------------------------------------------------------

  -- Whether the venue has any money record: a payment (any status), a ledger row or a $0 close.
  create or replace function venue.has_money_records(p_venue uuid)
  returns boolean
  language plpgsql
  stable
  security definer
  set search_path = ''
  as $fn$
  begin
    return exists (select 1 from venue.payments p where p.venue_id = p_venue)
        or exists (select 1 from venue.ledger_entries l where l.venue_id = p_venue)
        or exists (select 1 from venue.empty_tab_closes c where c.venue_id = p_venue);
  end;
  $fn$;

  -- Before a venue is deleted: with no money record, the delete goes ahead;
  -- with one, the venue is archived instead (see the top of this file) and the
  -- delete skips it. archived_at is stamped first, so keep_an_owner lets its
  -- staff go.
  create or replace function venue.archive_instead_of_delete()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  begin
    if old.archived_at is not null then
      return null;
    end if;
    if not venue.has_money_records(old.id) then
      return old;
    end if;
    update venue.venues v set archived_at = now() where v.id = old.id;
    -- What a delete would take away (on delete cascade or set null), but the money records and what they stand on.
    delete from public.membership_plans m where m.venue_id = old.id;
    delete from public.event_venues e where e.venue_id = old.id;
    delete from public.rated_matches r where r.venue_id = old.id;
    update public.venue_profiles p set venue_id = null where p.venue_id = old.id;
    delete from venue.invites i where i.venue_id = old.id;
    delete from venue.staff s where s.venue_id = old.id;
    return null;
  end;
  $fn$;

  drop trigger if exists archive_instead_of_delete on venue.venues;
  create trigger archive_instead_of_delete
    before delete on venue.venues
    for each row execute function venue.archive_instead_of_delete();

  -- An archived venue's own row stays as it was archived.
  create or replace function venue.keep_archived_venue()
  returns trigger
  language plpgsql
  set search_path = ''
  as $fn$
  begin
    if old.archived_at is not null then
      raise exception 'This venue is archived. Nothing can be added to it or changed.';
    end if;
    return new;
  end;
  $fn$;

  drop trigger if exists keep_archived_venue on venue.venues;
  create trigger keep_archived_venue
    before update on venue.venues
    for each row execute function venue.keep_archived_venue();

  -- Nothing is added to an archived venue, changed or taken away. The
  -- trigger's arguments name the columns that may still be cleared (set to
  -- null) on an archived venue's row, by the delete of a person, a rate or an
  -- event they point at; no other column may change.
  create or replace function venue.refuse_archived()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  declare
    v_venue uuid;
    v_new jsonb;
    v_old jsonb;
    v_col text;
  begin
    if tg_op = 'INSERT' then
      v_venue := new.venue_id;
    else
      v_venue := old.venue_id;
    end if;
    if not exists (select 1 from venue.venues v where v.id = v_venue and v.archived_at is not null) then
      if tg_op = 'DELETE' then
        return old;
      end if;
      return new;
    end if;
    if tg_op = 'UPDATE' then
      v_new := pg_catalog.to_jsonb(new);
      v_old := pg_catalog.to_jsonb(old);
      if (v_new - tg_argv) = (v_old - tg_argv) then
        foreach v_col in array coalesce(tg_argv, '{}'::text[]) loop
          if v_new -> v_col <> 'null'::jsonb and v_new -> v_col is distinct from v_old -> v_col then
            raise exception 'This venue is archived. Nothing can be added to it or changed.';
          end if;
        end loop;
        return new;
      end if;
    end if;
    raise exception 'This venue is archived. Nothing can be added to it or changed.';
  end;
  $fn$;

  drop trigger if exists refuse_archived on venue.staff;
  create trigger refuse_archived
    before insert or update on venue.staff
    for each row execute function venue.refuse_archived();
  drop trigger if exists refuse_archived on venue.invites;
  create trigger refuse_archived
    before insert or update on venue.invites
    for each row execute function venue.refuse_archived('created_by', 'accepted_by');
  drop trigger if exists refuse_archived on venue.tables;
  create trigger refuse_archived
    before insert or update or delete on venue.tables
    for each row execute function venue.refuse_archived();
  drop trigger if exists refuse_archived on venue.rates;
  create trigger refuse_archived
    before insert or update or delete on venue.rates
    for each row execute function venue.refuse_archived();
  drop trigger if exists refuse_archived on venue.sessions;
  create trigger refuse_archived
    before insert or update on venue.sessions
    for each row execute function venue.refuse_archived('opened_by', 'closed_by', 'rate_id', 'event_id', 'match_id');

  -- ---------------------------------------------------------------------------
  -- 0005's keep_an_owner, leaving an archived venue alone
  -- ---------------------------------------------------------------------------

  -- A venue always keeps at least one owner. The venue row is locked first, so
  -- two owners stepping down at once cannot both pass the check. Deleting the
  -- venue itself removes its staff, owners included, and so does archiving it.
  create or replace function venue.keep_an_owner()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  begin
    if old.role <> 'owner' or (tg_op = 'UPDATE' and new.role = 'owner') then
      return null;
    end if;
    perform 1 from venue.venues v where v.id = old.venue_id and v.archived_at is null for update;
    if not found then
      return null;
    end if;
    if not exists (select 1 from venue.staff s where s.venue_id = old.venue_id and s.role = 'owner') then
      raise exception 'A venue needs at least one owner. Make someone else an owner first.';
    end if;
    return null;
  end;
  $fn$;

  -- ---------------------------------------------------------------------------
  -- The venue's name, to the public, for an open venue only
  -- ---------------------------------------------------------------------------

  -- 0140's: a venue's name, for a leaderboard's heading. Null: no such venue, or archived.
  create or replace function public.server_rankings_venue(p_venue uuid)
  returns text
  language plpgsql
  stable
  security definer
  set search_path = ''
  as $fn$
  begin
    return (select v.name from venue.venues v where v.id = p_venue and v.archived_at is null);
  end;
  $fn$;

  -- 0180's: a venue's name and currency, for plan prices and the player's list. No row: no such venue, or archived.
  create or replace function public.server_memberships_venue(p_venue uuid)
  returns table (name text, currency text)
  language plpgsql
  stable
  security definer
  set search_path = ''
  as $fn$
  begin
    return query select v.name, v.currency from venue.venues v where v.id = p_venue and v.archived_at is null;
  end;
  $fn$;

  -- ---------------------------------------------------------------------------
  -- Grants
  -- ---------------------------------------------------------------------------

  revoke all on function venue.has_money_records(uuid) from public, anon, authenticated, runout_server;
  revoke all on function venue.archive_instead_of_delete() from public, anon, authenticated, runout_server;
  revoke all on function venue.keep_archived_venue() from public, anon, authenticated, runout_server;
  revoke all on function venue.refuse_archived() from public, anon, authenticated, runout_server;
  revoke all on function venue.keep_an_owner() from public, anon, authenticated, runout_server;
  revoke all on function public.server_rankings_venue(uuid) from public, anon, authenticated;
  revoke all on function public.server_memberships_venue(uuid) from public, anon, authenticated;
  grant execute on function public.server_rankings_venue(uuid) to runout_server;
  grant execute on function public.server_memberships_venue(uuid) to runout_server;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on function venue.has_money_records(uuid) from service_role';
    execute 'revoke all on function venue.archive_instead_of_delete() from service_role';
    execute 'revoke all on function venue.keep_archived_venue() from service_role';
    execute 'revoke all on function venue.refuse_archived() from service_role';
    execute 'revoke all on function venue.keep_an_owner() from service_role';
    execute 'revoke all on function public.server_rankings_venue(uuid) from service_role';
    execute 'revoke all on function public.server_memberships_venue(uuid) from service_role';
  end if;
end;
$migration$;
