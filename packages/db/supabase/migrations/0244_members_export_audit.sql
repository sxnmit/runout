-- A hall's member list download (GET /api/v1/memberships/venues/:venueId/members/export).
-- An owner or a manager of a hall downloads its members as a CSV file: the
-- same names, plans, statuses and dates the member list shows them, and
-- nothing more (no email, no phone). The file is built by the server from
-- 0180's tables, in the same transaction as this file's audit entry, and is
-- never stored.
--
--   server_venue_members_exported   writes one audit entry for one download:
--                                   actor the account that downloaded, no
--                                   subject, detail {venueId, rows} (the
--                                   hall's id and how many rows the file
--                                   held). Refused (42501) unless the actor
--                                   is the hall's owner or manager now, so a
--                                   download by anyone else can't be written
--                                   as if it happened. Never a name, a plan,
--                                   an email or which members were in it.
--
-- The audit log's action check gains 'venue.members_exported'; the list is
-- read from the check itself, as 0233 and 0239 do, so any order with other
-- blocks works. Execute is runout_server's only. Safe to run more than once.
-- Depends on 0012 (runout_server), 0017 (server_venue_role), 0100 (audit_log,
-- account_audit) and 0180 (memberships).
--
-- To take it back: drop the function. To narrow the action check, first
-- delete the audit rows with action 'venue.members_exported'.

do $migration$
declare
  v_def text;
  v_list text;
begin
  -- -------------------------------------------------------------------------
  -- Audit actions: whatever the check allows now, plus this file's one
  -- -------------------------------------------------------------------------
  select pg_catalog.pg_get_constraintdef(c.oid) into v_def
    from pg_catalog.pg_constraint c
   where c.conrelid = 'public.audit_log'::regclass and c.conname = 'audit_log_action_check';
  if v_def is null then
    raise exception '0244 needs 0100''s audit_log_action_check';
  end if;
  select pg_catalog.string_agg(pg_catalog.quote_literal(a), ', ' order by a) into v_list
    from (
      select r.m[1] as a from pg_catalog.regexp_matches(v_def, '''([^'']+)''', 'g') as r(m)
      union
      select 'venue.members_exported'
    ) actions;
  alter table public.audit_log drop constraint audit_log_action_check;
  execute pg_catalog.format('alter table public.audit_log add constraint audit_log_action_check check (action in (%s))', v_list);

  -- -------------------------------------------------------------------------
  -- What the server calls (as runout_server)
  -- -------------------------------------------------------------------------
  create or replace function public.server_venue_members_exported(p_actor uuid, p_venue uuid, p_rows integer)
  returns void
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  declare
    v_role text;
  begin
    if p_actor is null or p_venue is null or p_rows is null or p_rows < 0 then
      raise exception 'a download needs its account, its hall and a row count' using errcode = '22023';
    end if;
    v_role := public.server_venue_role(p_venue, p_actor);
    if v_role is null or v_role not in ('owner', 'manager') then
      raise exception 'only the hall''s owner or a manager can download its members' using errcode = '42501';
    end if;
    perform public.account_audit(p_actor, null, 'venue.members_exported',
      pg_catalog.jsonb_build_object('venueId', p_venue, 'rows', p_rows));
  end
  $fn$;

  revoke all on function public.server_venue_members_exported(uuid, uuid, integer) from public, anon, authenticated;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.server_venue_members_exported(uuid, uuid, integer) from service_role';
  end if;
  grant execute on function public.server_venue_members_exported(uuid, uuid, integer) to runout_server;
end
$migration$;
