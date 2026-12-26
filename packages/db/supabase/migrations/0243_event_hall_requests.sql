-- A director puts their own event at a hall (decision 0050). Until now only a
-- hall's owner or manager could, on the web, by pasting the event's director
-- link (0181). Now the director picks a hall from the hall finder, from the
-- event itself, on the web or the phone:
--
--   - a director signed in as that hall's owner or manager: the event is put
--     there at once;
--   - anyone else signed in: a request waits for the hall. Its owner and
--     managers see it in the apps (web and phone) and accept it (the event is
--     put there) or turn it down. Nobody is emailed or texted.
--   - the director sees the answer on the event, and can take a waiting
--     request back, or take the event off its hall, at any time.
--
--   event_hall_requests  one row per event: the hall asked last, what it said
--                        (waiting, accepted, refused) and when. No account id
--                        is kept here (the audit log has who), so nothing in
--                        it says who asked. A new request to another hall
--                        replaces the row. The row goes with its event or its
--                        hall (on delete cascade), when the director takes a
--                        waiting request back, when the event is put at a hall
--                        another way, and (if answered) when the event comes
--                        off its hall. A request nobody answers expires after
--                        14 days: it no longer counts toward the hall's 50, the
--                        hall no longer sees it or can answer it, and the
--                        director sees that the hall didn't answer.
--   event_hall_refusals  one row per event and hall that turned it down: when.
--                        Kept apart from the request so that nothing the
--                        director does (ask another hall, take that back, take
--                        the event off its hall) clears it within the day. It
--                        goes with its event or hall, when that hall puts the
--                        event there itself, and when the same event asks
--                        again after the day.
--
-- Every change to where an event is goes through the functions below, which
-- write the audit log with ids only (eventId, venueId, the hall it came from,
-- and by: director or hall). The actor is the signed-in account; a director
-- who takes the event off with the director key alone has no account, so that
-- entry has no actor:
--   event.hall_asked           a request was made (or replaced one)
--   event.hall_ask_withdrawn   the director took a waiting request back
--   event.hall_accepted        the hall accepted; the event is there now
--   event.hall_refused         the hall turned it down
--   event.hall_linked          put there at once (by: director, the director
--                              is the hall's owner or manager; by: hall, its
--                              owner or manager pasted the director link)
--   event.hall_unlinked        taken off (by: director, with the key; by:
--                              hall, its owner or manager)
-- So runout_server loses its plain insert, update and delete on
-- public.event_venues (0181) and keeps only select. A re-run of 0181 gives
-- them back; re-run this file after it.
--
-- The server checks the director key (and the sign-in) before it calls these.
-- The functions check the hall role themselves too (owner or manager, from
-- venue.staff), so the server role can't put an event at a hall for a user
-- who isn't its owner or manager.
--
-- Limits inside the database: at most 50 waiting requests at one hall (a new
-- one answers busy; requests older than 14 days don't count), and a hall that
-- turned an event down can't be asked again for that event for 24 hours
-- (refused-recently), whatever else happens to the event in that day.
-- Per-account limits are the server's (api_limits).
--
-- The audit log's action check gains the six actions; the list is read from the
-- check itself (as 0233 and 0239 do), so any order with other files works.
-- Execute is runout_server's only. Safe to run more than once. Depends on 0002
-- (tournaments), 0005 (venue.venues, venue.staff), 0012 (runout_server), 0100
-- (audit_log) and 0181 (event_venues).
--
-- To take it back: drop the nine event_hall_* functions and both tables,
-- grant insert, delete and update (venue_id, set_by, set_at) on
-- public.event_venues to runout_server again (0181's grants), and to narrow
-- the action check, first delete the audit rows with the six actions.

do $migration$
declare
  v_def text;
  v_list text;
begin
  -- -------------------------------------------------------------------------
  -- Audit actions: whatever the check allows now, plus this file's six
  -- -------------------------------------------------------------------------
  select pg_catalog.pg_get_constraintdef(c.oid) into v_def
    from pg_catalog.pg_constraint c
   where c.conrelid = 'public.audit_log'::regclass and c.conname = 'audit_log_action_check';
  if v_def is null then
    raise exception '0243 needs 0100''s audit_log_action_check';
  end if;
  select pg_catalog.string_agg(pg_catalog.quote_literal(a), ', ' order by a) into v_list
    from (
      select r.m[1] as a from pg_catalog.regexp_matches(v_def, '''([^'']+)''', 'g') as r(m)
      union
      select unnest(array['event.hall_asked', 'event.hall_ask_withdrawn', 'event.hall_accepted', 'event.hall_refused', 'event.hall_linked', 'event.hall_unlinked'])
    ) actions;
  alter table public.audit_log drop constraint audit_log_action_check;
  execute pg_catalog.format('alter table public.audit_log add constraint audit_log_action_check check (action in (%s))', v_list);

  -- -------------------------------------------------------------------------
  -- The requests
  -- -------------------------------------------------------------------------
  create table if not exists public.event_hall_requests (
    event_id text primary key references public.tournaments (id) on delete cascade,
    venue_id uuid not null references venue.venues (id) on delete cascade,
    status text not null check (status in ('waiting', 'accepted', 'refused')),
    asked_at timestamptz not null,
    answered_at timestamptz,
    constraint event_hall_requests_answered check ((status = 'waiting') = (answered_at is null))
  );
  create index if not exists event_hall_requests_by_venue on public.event_hall_requests (venue_id, status, asked_at desc);
  alter table public.event_hall_requests enable row level security;
  -- No policies: only the functions below reach it.
  revoke all on public.event_hall_requests from public, anon, authenticated, runout_server;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on public.event_hall_requests from service_role';
  end if;

  -- Who turned which event down, and when (the 24 hours after a refusal).
  create table if not exists public.event_hall_refusals (
    event_id text not null references public.tournaments (id) on delete cascade,
    venue_id uuid not null references venue.venues (id) on delete cascade,
    refused_at timestamptz not null,
    primary key (event_id, venue_id)
  );
  create index if not exists event_hall_refusals_by_venue on public.event_hall_refusals (venue_id);
  alter table public.event_hall_refusals enable row level security;
  revoke all on public.event_hall_refusals from public, anon, authenticated, runout_server;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on public.event_hall_refusals from service_role';
  end if;

  -- The read functions take the time now (an earlier draft of this file had none).
  drop function if exists public.server_event_hall_requests(uuid, uuid);
  drop function if exists public.server_event_hall_state(text);

  -- Only these functions change where an event is.
  revoke insert, update, delete on public.event_venues from runout_server;
  revoke update (venue_id, set_by, set_at) on public.event_venues from runout_server;

  -- -------------------------------------------------------------------------
  -- Helpers (run only from inside the functions below)
  -- -------------------------------------------------------------------------

  -- True when p_user is an owner or a manager of the hall.
  create or replace function public.event_hall_runs(p_venue uuid, p_user uuid)
  returns boolean
  language sql
  stable
  security definer
  set search_path = ''
  as $fn$
    select p_venue is not null and p_user is not null and exists (
      select 1 from venue.staff s where s.venue_id = p_venue and s.user_id = p_user and s.role in ('owner', 'manager')
    )
  $fn$;

  -- Puts the event at the hall (replacing any other) and writes event.hall_linked
  -- or event.hall_accepted; the request row goes, or is marked accepted.
  create or replace function public.event_hall_put(p_event_id text, p_venue uuid, p_actor uuid, p_at timestamptz, p_action text, p_by text)
  returns void
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  declare
    v_from uuid;
  begin
    select e.venue_id into v_from from public.event_venues e where e.event_id = p_event_id for update;
    insert into public.event_venues as e (event_id, venue_id, set_by, set_at) values (p_event_id, p_venue, p_actor, p_at)
      on conflict (event_id) do update set venue_id = excluded.venue_id, set_by = excluded.set_by, set_at = excluded.set_at;
    -- The hall has the event now, so its earlier no is over.
    delete from public.event_hall_refusals f where f.event_id = p_event_id and f.venue_id = p_venue;
    if p_action = 'event.hall_accepted' then
      update public.event_hall_requests r set status = 'accepted', answered_at = p_at where r.event_id = p_event_id;
    else
      delete from public.event_hall_requests r where r.event_id = p_event_id;
    end if;
    insert into public.audit_log (actor, subject, action, detail)
    values (p_actor, null, p_action, jsonb_strip_nulls(jsonb_build_object('eventId', p_event_id, 'venueId', p_venue, 'from', v_from, 'by', p_by)));
  end
  $fn$;

  -- -------------------------------------------------------------------------
  -- What the server calls (as runout_server)
  -- -------------------------------------------------------------------------

  -- The director (signed in as p_actor, key checked by the server) asks to put
  -- the event at the hall. {status}: linked (the director runs the hall: put
  -- there at once), waiting (a request now waits; asking the same hall twice
  -- is waiting again, with no second entry), already (it is there now),
  -- refused-recently, busy, no-event or no-venue.
  create or replace function public.server_event_hall_ask(p_event_id text, p_venue uuid, p_actor uuid, p_at timestamptz)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  declare
    v_current uuid;
    v_row public.event_hall_requests;
  begin
    if p_actor is null or p_at is null then
      raise exception 'a hall request needs the signed-in account and the time';
    end if;
    -- The event must exist (a key share lock never holds up a save).
    perform 1 from public.tournaments t where t.id = p_event_id for key share;
    if not found then
      return jsonb_build_object('status', 'no-event');
    end if;
    perform 1 from venue.venues v where v.id = p_venue for key share;
    if not found then
      return jsonb_build_object('status', 'no-venue');
    end if;
    select e.venue_id into v_current from public.event_venues e where e.event_id = p_event_id;
    if v_current = p_venue then
      return jsonb_build_object('status', 'already');
    end if;
    if public.event_hall_runs(p_venue, p_actor) then
      perform public.event_hall_put(p_event_id, p_venue, p_actor, p_at, 'event.hall_linked', 'director');
      return jsonb_build_object('status', 'linked');
    end if;
    select * into v_row from public.event_hall_requests r where r.event_id = p_event_id for update;
    -- A no from this hall holds for the day, whatever was asked, taken back or
    -- taken off since (its own record, not the request row). Older ones go.
    delete from public.event_hall_refusals f where f.event_id = p_event_id and f.refused_at <= p_at - interval '24 hours';
    if exists (select 1 from public.event_hall_refusals f where f.event_id = p_event_id and f.venue_id = p_venue) then
      return jsonb_build_object('status', 'refused-recently');
    end if;
    if v_row.venue_id = p_venue and v_row.status = 'waiting' and v_row.asked_at > p_at - interval '14 days' then
      return jsonb_build_object('status', 'waiting');
    end if;
    if (select count(*) from public.event_hall_requests r
         where r.venue_id = p_venue and r.status = 'waiting' and r.asked_at > p_at - interval '14 days'
           and r.event_id <> p_event_id) >= 50 then
      return jsonb_build_object('status', 'busy');
    end if;
    insert into public.event_hall_requests as r (event_id, venue_id, status, asked_at, answered_at)
    values (p_event_id, p_venue, 'waiting', p_at, null)
      on conflict (event_id) do update set venue_id = excluded.venue_id, status = 'waiting', asked_at = excluded.asked_at, answered_at = null;
    insert into public.audit_log (actor, subject, action, detail)
    values (p_actor, null, 'event.hall_asked', jsonb_strip_nulls(jsonb_build_object(
      'eventId', p_event_id, 'venueId', p_venue,
      'replaced', case when v_row.status = 'waiting' and v_row.venue_id <> p_venue then v_row.venue_id end)));
    return jsonb_build_object('status', 'waiting');
  end
  $fn$;

  -- The director takes a waiting request back (key checked by the server;
  -- p_actor is the signed-in account or null). {status}: withdrawn or none.
  create or replace function public.server_event_hall_withdraw(p_event_id text, p_actor uuid)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  declare
    v_venue uuid;
  begin
    delete from public.event_hall_requests r where r.event_id = p_event_id and r.status = 'waiting' returning r.venue_id into v_venue;
    if v_venue is null then
      return jsonb_build_object('status', 'none');
    end if;
    insert into public.audit_log (actor, subject, action, detail)
    values (p_actor, null, 'event.hall_ask_withdrawn', jsonb_build_object('eventId', p_event_id, 'venueId', v_venue));
    return jsonb_build_object('status', 'withdrawn');
  end
  $fn$;

  -- The hall's owner or manager (p_actor) answers a waiting request.
  -- {status}: accepted, refused, forbidden (not its owner or manager) or gone
  -- (no request from that event waits there: taken back, answered, asked of
  -- another hall since, or older than 14 days).
  create or replace function public.server_event_hall_answer(p_event_id text, p_venue uuid, p_actor uuid, p_accept boolean, p_at timestamptz)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  begin
    if p_accept is null or p_at is null then
      raise exception 'an answer is accept or refuse, at a time';
    end if;
    if not public.event_hall_runs(p_venue, p_actor) then
      return jsonb_build_object('status', 'forbidden');
    end if;
    perform 1 from public.event_hall_requests r
     where r.event_id = p_event_id and r.venue_id = p_venue and r.status = 'waiting'
       and r.asked_at > p_at - interval '14 days'
       for update;
    if not found then
      return jsonb_build_object('status', 'gone');
    end if;
    if p_accept then
      perform public.event_hall_put(p_event_id, p_venue, p_actor, p_at, 'event.hall_accepted', 'hall');
      return jsonb_build_object('status', 'accepted');
    end if;
    update public.event_hall_requests r set status = 'refused', answered_at = p_at where r.event_id = p_event_id;
    insert into public.event_hall_refusals as f (event_id, venue_id, refused_at) values (p_event_id, p_venue, p_at)
      on conflict (event_id, venue_id) do update set refused_at = excluded.refused_at;
    insert into public.audit_log (actor, subject, action, detail)
    values (p_actor, null, 'event.hall_refused', jsonb_build_object('eventId', p_event_id, 'venueId', p_venue));
    return jsonb_build_object('status', 'refused');
  end
  $fn$;

  -- The hall's owner or manager puts the event there with its director link
  -- (the server checked the key). {status}: linked, forbidden or no-event.
  create or replace function public.server_event_hall_link(p_event_id text, p_venue uuid, p_actor uuid, p_at timestamptz)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  begin
    if not public.event_hall_runs(p_venue, p_actor) then
      return jsonb_build_object('status', 'forbidden');
    end if;
    perform 1 from public.tournaments t where t.id = p_event_id for key share;
    if not found then
      return jsonb_build_object('status', 'no-event');
    end if;
    perform public.event_hall_put(p_event_id, p_venue, p_actor, p_at, 'event.hall_linked', 'hall');
    return jsonb_build_object('status', 'linked');
  end
  $fn$;

  -- Takes the event off its hall. p_by director: the server checked the key
  -- (p_actor is the signed-in account or null). p_by hall: p_actor must be an
  -- owner or manager of the hall it is at. {status}: unlinked, none (it was at
  -- no hall) or forbidden. An answered request row goes too; a waiting one
  -- (to another hall) stays, and so does a refusal (event_hall_refusals).
  create or replace function public.server_event_hall_unlink(p_event_id text, p_actor uuid, p_by text)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  declare
    v_venue uuid;
  begin
    if p_by is null or p_by not in ('director', 'hall') then
      raise exception 'p_by is director or hall';
    end if;
    perform 1 from public.tournaments t where t.id = p_event_id for key share;
    select e.venue_id into v_venue from public.event_venues e where e.event_id = p_event_id for update;
    if p_by = 'hall' and not public.event_hall_runs(v_venue, p_actor) then
      return jsonb_build_object('status', 'forbidden');
    end if;
    delete from public.event_hall_requests r where r.event_id = p_event_id and r.status <> 'waiting';
    if v_venue is null then
      return jsonb_build_object('status', 'none');
    end if;
    delete from public.event_venues e where e.event_id = p_event_id;
    insert into public.audit_log (actor, subject, action, detail)
    values (p_actor, null, 'event.hall_unlinked', jsonb_build_object('eventId', p_event_id, 'venueId', v_venue, 'by', p_by));
    return jsonb_build_object('status', 'unlinked');
  end
  $fn$;

  -- The requests waiting at a hall at p_at (asked in the 14 days before),
  -- oldest first (at most 100), for its owner or manager; null for anyone
  -- else. Each: the event's id, name and date from its public copy, and when
  -- it was asked. Nothing about who asked.
  create or replace function public.server_event_hall_requests(p_venue uuid, p_actor uuid, p_at timestamptz)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
  as $fn$
  begin
    if not public.event_hall_runs(p_venue, p_actor) then
      return null;
    end if;
    return coalesce((
      select jsonb_agg(jsonb_build_object(
               'eventId', q.event_id, 'name', q.name, 'date', q.date,
               'askedAt', (extract(epoch from q.asked_at) * 1000)::bigint) order by q.asked_at, q.event_id)
        from (
          select r.event_id, r.asked_at,
                 coalesce(t.state ->> 'name', '') as name, coalesce(t.state ->> 'date', '') as date
            from public.event_hall_requests r join public.tournaments t on t.id = r.event_id
           where r.venue_id = p_venue and r.status = 'waiting' and r.asked_at > p_at - interval '14 days'
           order by r.asked_at, r.event_id
           limit 100
        ) q
    ), '[]'::jsonb);
  end
  $fn$;

  -- Where the event is and its last request, for its director (the server
  -- checked the key): {venue: {venueId, venueName} or null, request:
  -- {venueId, venueName, status, askedAt, answeredAt} or null}. A request for
  -- the hall it is at now, already accepted, is left out (venue says it). A
  -- waiting request older than 14 days at p_at reads expired.
  create or replace function public.server_event_hall_state(p_event_id text, p_at timestamptz)
  returns jsonb
  language sql
  stable
  security definer
  set search_path = ''
  as $fn$
    select jsonb_build_object(
      'venue', (select jsonb_build_object('venueId', e.venue_id, 'venueName', v.name)
                  from public.event_venues e join venue.venues v on v.id = e.venue_id
                 where e.event_id = p_event_id),
      'request', (select jsonb_build_object('venueId', r.venue_id, 'venueName', v.name,
                                            'status', case when r.status = 'waiting' and r.asked_at <= p_at - interval '14 days' then 'expired' else r.status end,
                                            'askedAt', (extract(epoch from r.asked_at) * 1000)::bigint,
                                            'answeredAt', (extract(epoch from r.answered_at) * 1000)::bigint)
                    from public.event_hall_requests r join venue.venues v on v.id = r.venue_id
                   where r.event_id = p_event_id
                     and not (r.status = 'accepted' and exists (
                       select 1 from public.event_venues e where e.event_id = r.event_id and e.venue_id = r.venue_id))))
  $fn$;

  revoke all on function public.event_hall_runs(uuid, uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.event_hall_put(text, uuid, uuid, timestamptz, text, text) from public, anon, authenticated, runout_server;
  revoke all on function public.server_event_hall_ask(text, uuid, uuid, timestamptz) from public, anon, authenticated;
  revoke all on function public.server_event_hall_withdraw(text, uuid) from public, anon, authenticated;
  revoke all on function public.server_event_hall_answer(text, uuid, uuid, boolean, timestamptz) from public, anon, authenticated;
  revoke all on function public.server_event_hall_link(text, uuid, uuid, timestamptz) from public, anon, authenticated;
  revoke all on function public.server_event_hall_unlink(text, uuid, text) from public, anon, authenticated;
  revoke all on function public.server_event_hall_requests(uuid, uuid, timestamptz) from public, anon, authenticated;
  revoke all on function public.server_event_hall_state(text, timestamptz) from public, anon, authenticated;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.event_hall_runs(uuid, uuid), public.event_hall_put(text, uuid, uuid, timestamptz, text, text),'
         || ' public.server_event_hall_ask(text, uuid, uuid, timestamptz), public.server_event_hall_withdraw(text, uuid),'
         || ' public.server_event_hall_answer(text, uuid, uuid, boolean, timestamptz), public.server_event_hall_link(text, uuid, uuid, timestamptz),'
         || ' public.server_event_hall_unlink(text, uuid, text), public.server_event_hall_requests(uuid, uuid, timestamptz),'
         || ' public.server_event_hall_state(text, timestamptz) from service_role';
  end if;
  grant execute on function public.server_event_hall_ask(text, uuid, uuid, timestamptz) to runout_server;
  grant execute on function public.server_event_hall_withdraw(text, uuid) to runout_server;
  grant execute on function public.server_event_hall_answer(text, uuid, uuid, boolean, timestamptz) to runout_server;
  grant execute on function public.server_event_hall_link(text, uuid, uuid, timestamptz) to runout_server;
  grant execute on function public.server_event_hall_unlink(text, uuid, text) to runout_server;
  grant execute on function public.server_event_hall_requests(uuid, uuid, timestamptz) to runout_server;
  grant execute on function public.server_event_hall_state(text, timestamptz) to runout_server;
end
$migration$;
