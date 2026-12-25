-- One device key for one thing, without touching any other key on that device
-- (docs/decisions/0043-league-operator-on-phone.md D-P03).
--
-- 0232's "Get my events back" (server_access_recover) clears every key a
-- device holds and hands out fresh ones for the newest 100 things the account
-- owns. That is right for a new phone, but wrong right after making a league:
-- a director link this phone shared would stop working, and anything past the
-- newest 100 would lose its key here. This file adds
--   server_access_grant(p_user, p_device, p_kind, p_thing, p_id, p_hash)
-- which gives the device p_device (when it is p_user's) or a new one a device
-- key for the one thing p_thing/p_id, only when p_user owns it. Only that
-- thing's key on that device is replaced; every other grant stays as it was.
-- Answers {status, deviceId}. Status: 'ok', 'not-owner' (also for a thing that
-- doesn't exist), 'too-many-devices' (with max), 'no-account' or 'invalid'.
--
-- It hands out nothing recover wouldn't: the account must already own the
-- thing (server_access_claim). The device limit (10) is recover's. The audit
-- entry is 0232's 'access.recovered', ids and counts only, so the audit check
-- is not changed here.
--
-- Safe to run more than once. Depends on 0232.
--
-- To take it back: drop function public.server_access_grant(uuid, uuid, text, text, text, text).

do $migration$
begin
  create or replace function public.server_access_grant(p_user uuid, p_device uuid, p_kind text, p_thing text, p_id text, p_hash text)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  declare
    v_owner uuid;
    v_device uuid;
    v_count integer;
    v_uuid uuid;
  begin
    if p_user is null or not exists (select 1 from public.accounts a where a.user_id = p_user) then
      return pg_catalog.jsonb_build_object('status', 'no-account');
    end if;
    if p_kind is null or p_kind not in ('phone', 'browser')
       or p_hash is null or p_hash !~ '^[0-9a-f]{64}$'
       or p_thing is null or p_thing not in ('event', 'league', 'team') or p_id is null then
      return pg_catalog.jsonb_build_object('status', 'invalid');
    end if;
    if (p_thing = 'event' and p_id !~ '^[a-z0-9]{6,16}$')
       or (p_thing <> 'event' and p_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
      return pg_catalog.jsonb_build_object('status', 'not-owner');
    end if;
    if p_thing <> 'event' then
      v_uuid := p_id::uuid;
    end if;
    -- The same lock as recover, so the device count holds.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('runout.access.' || p_user::text));

    select o.id into v_owner
      from access.owners o
     where o.account_id = p_user
       and ((p_thing = 'event' and o.event_id = p_id)
         or (p_thing = 'league' and o.league_id = v_uuid)
         or (p_thing = 'team' and o.team_id = v_uuid));
    if v_owner is null then
      return pg_catalog.jsonb_build_object('status', 'not-owner');
    end if;

    if p_device is not null then
      select d.id into v_device from access.devices d where d.id = p_device and d.account_id = p_user for update;
    end if;
    if v_device is not null then
      update access.devices d set kind = p_kind, last_used_at = pg_catalog.now() where d.id = v_device;
    else
      select pg_catalog.count(*) into v_count from access.devices d where d.account_id = p_user;
      if v_count >= 10 then
        return pg_catalog.jsonb_build_object('status', 'too-many-devices', 'max', 10);
      end if;
      insert into access.devices (account_id, kind) values (p_user, p_kind) returning id into v_device;
    end if;

    -- Only this thing's key on this device: every other grant is left alone.
    delete from access.grants g where g.device_id = v_device and g.owner_id = v_owner;
    insert into access.grants (device_id, owner_id, key_hash) values (v_device, v_owner, p_hash);

    perform public.account_audit(p_user, p_user, 'access.recovered',
      pg_catalog.jsonb_build_object('deviceId', v_device,
        'events', case when p_thing = 'event' then 1 else 0 end,
        'leagues', case when p_thing = 'league' then 1 else 0 end,
        'teams', case when p_thing = 'team' then 1 else 0 end));
    return pg_catalog.jsonb_build_object('status', 'ok', 'deviceId', v_device);
  end;
  $fn$;

  revoke all on function public.server_access_grant(uuid, uuid, text, text, text, text) from public, anon, authenticated;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.server_access_grant(uuid, uuid, text, text, text, text) from service_role';
  end if;
  grant execute on function public.server_access_grant(uuid, uuid, text, text, text, text) to runout_server;
end
$migration$;
