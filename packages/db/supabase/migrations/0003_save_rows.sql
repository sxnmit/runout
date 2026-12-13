-- Runout v3: player and registration rows written on every save.
-- Run 0001_tournaments.sql and 0002_signups.sql first, then this. Whenever any
-- of the three changes, run all of them again in number order.
--
-- The event JSON stays the director's source of truth. Each time it is saved,
-- every player in it also gets a players row and a registrations row, so later
-- tables (matches, games) can point at real rows:
--   - A player added from a sign-up keeps that sign-up's registration, which
--     is matched by phone as before. The save only links it to the player in
--     the JSON (entry_id). Its status stays with the sign-up list.
--   - A player the director typed in has no phone, so nothing is known that
--     could tell them apart from someone else with the same name. They get a
--     players row of their own that belongs to this event only (only_in_event)
--     and a registration with source 'director'. They are never merged with
--     anyone, by name or otherwise. They are not sign-ups: 0002's functions
--     count and list source 'signup' only, so they take no sign-up spot and
--     never show on the public sign-up page.
--   - A typed-in player who is taken off the list keeps their registration,
--     marked withdrawn. Nothing is deleted.
-- No money is stored here: whether someone has paid stays in the JSON.
--
-- The rows are written by a trigger when the private copy is stored, inside
-- the same transaction as the save but in a block of its own: if writing them
-- fails, only they are rolled back and the save goes through as before. A
-- write that would wait on a lock gives up after 300ms (lock_timeout below)
-- instead of running into the 3s limit on the public key's statements, which
-- would cancel the whole save. The last failure, if any, is kept in
-- tournament_keys.rows_error (see Tables below). Older app versions
-- keep calling save_tournament exactly as they do now.
--
-- Rows for events saved before this script are not written until each event is
-- saved again. Filling them in for past events is Sunny's call; when wanted,
-- run as the database owner, one event at a time, each as its own statement
-- (so each is its own transaction and holds its locks only briefly):
--   select public.write_event_rows(t.id, coalesce(k.private, t.state))
--     from public.tournaments t join public.tournament_keys k on k.id = t.id
--    where t.id = '<event id>';
-- If one stops with "lock not available", that event was being saved: run it
-- again. Safe to run more than once.

-- 0002 adds registrations.source and narrows its functions to sign-ups. A
-- database still on an older 0002 would count typed-in players as sign-ups,
-- so stop here, before anything changes.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'registrations' and column_name = 'source'
  ) then
    raise exception 'public.registrations has no source column. Run 0002_signups.sql again first, then this script.';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- A player found by phone, as before, or one typed in by a director, who
-- exists in that one event only and has no phone.
alter table public.players add column if not exists only_in_event text references public.tournaments (id) on delete cascade;
alter table public.players alter column phone drop not null;
alter table public.players alter column phone_key drop not null;
alter table public.players drop constraint if exists players_by_phone_or_one_event;
alter table public.players add constraint players_by_phone_or_one_event check (
  (phone is not null and phone_key is not null and only_in_event is null)
  or (phone is null and phone_key is null and only_in_event is not null)
);
-- Deleting an event removes its typed-in players by this column.
create index if not exists players_by_event on public.players (only_in_event);

-- registrations.source comes from 0002.
-- The player's id in the event JSON, while they are in the director's list.
alter table public.registrations add column if not exists entry_id text;
alter table public.registrations alter column phone drop not null;
alter table public.registrations drop constraint if exists registrations_source;
alter table public.registrations add constraint registrations_source check (
  (source = 'signup' and phone is not null) or source = 'director'
);
create unique index if not exists registrations_by_entry on public.registrations (event_id, entry_id);
create index if not exists registrations_by_player on public.registrations (player_id);

-- How the last save's rows went: the revision they were written for, and the
-- error if writing them failed (null when they were written). Only readable by
-- the database owner, like the rest of tournament_keys. To find failures:
--   select id, rows_rev, rows_error from public.tournament_keys where rows_error is not null;
alter table public.tournament_keys add column if not exists rows_rev integer;
alter table public.tournament_keys add column if not exists rows_error text;

-- ---------------------------------------------------------------------------
-- Writing the rows
-- ---------------------------------------------------------------------------

-- Brings one event's rows in line with its JSON. Safe to call any number of
-- times for the same JSON. Team events have no player list and are left alone,
-- and so is a list longer than an event can take sign-ups for (register_player's
-- 400), which no real event has.
create or replace function public.write_event_rows(p_event_id text, p_doc jsonb)
returns void
language plpgsql
security definer
set search_path = public
set lock_timeout = '300ms'
as $$
declare
  v_entry jsonb;
  v_entry_id text;
  v_name text;
  v_rating integer;
  v_signup uuid;
  v_player uuid;
  v_listed text[] := '{}';
  v_linked uuid[] := '{}';
begin
  if p_doc is null or p_doc ->> 'id' is distinct from p_event_id
     or p_doc ->> 'kind' = 'team' or jsonb_typeof(p_doc -> 'players') is distinct from 'array' then
    return;
  end if;
  if jsonb_array_length(p_doc -> 'players') > 400 then
    return;
  end if;

  for v_entry in select value from jsonb_array_elements(p_doc -> 'players') loop
    v_entry_id := v_entry ->> 'id';
    if jsonb_typeof(v_entry) <> 'object' or coalesce(v_entry_id, '') = '' or v_entry_id = any (v_listed) then
      continue;
    end if;
    v_listed := v_listed || v_entry_id;
    v_name := coalesce(v_entry ->> 'name', '');

    -- A player added from a sign-up for this event points at its registration.
    v_signup := null;
    if v_entry ->> 'registrationId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      select id into v_signup from public.registrations
       where id = (v_entry ->> 'registrationId')::uuid and event_id = p_event_id and source = 'signup'
         and not (id = any (v_linked));
    end if;

    if v_signup is not null then
      v_linked := v_linked || v_signup;
      -- One entry, one registration: take the entry off any other row first.
      -- A typed-in row losing it means the same person was saved before
      -- without their sign-up, so that row is withdrawn.
      update public.registrations
         set entry_id = null, status = case when source = 'director' then 'withdrawn' else status end
       where event_id = p_event_id and entry_id = v_entry_id and id <> v_signup;
      update public.registrations set entry_id = v_entry_id
       where id = v_signup and entry_id is distinct from v_entry_id;
      continue;
    end if;

    -- Typed in by the director. The rating is kept when it is a Fargo rating.
    v_rating := case
      when jsonb_typeof(v_entry -> 'rating') = 'number' and (v_entry ->> 'rating') ~ '^[0-9]{3}$'
      then (v_entry ->> 'rating')::integer
    end;
    select player_id into v_player from public.registrations
     where event_id = p_event_id and entry_id = v_entry_id and source = 'director';
    if v_player is null then
      -- A new typed-in entry. If it was linked to a sign-up and is now saved
      -- without the link (a save from the public copy, which has no
      -- registrationId), the sign-up is unlinked and this row takes the entry.
      -- If the link comes back on a later save, this row is withdrawn above and
      -- its players row stays, on nobody's list, until the event is deleted.
      update public.registrations set entry_id = null
       where event_id = p_event_id and entry_id = v_entry_id and source = 'signup';
      insert into public.players (name, only_in_event) values (v_name, p_event_id) returning id into v_player;
      insert into public.registrations (event_id, player_id, name, fargo_rating, status, source, entry_id)
      values (p_event_id, v_player, v_name, v_rating, 'confirmed', 'director', v_entry_id);
    else
      update public.players set name = v_name where id = v_player and name <> v_name;
      update public.registrations set name = v_name, fargo_rating = v_rating, status = 'confirmed'
       where event_id = p_event_id and entry_id = v_entry_id
         and (name, fargo_rating, status) is distinct from (v_name, v_rating, 'confirmed');
    end if;
  end loop;

  -- Off the list: typed-in players are withdrawn, never deleted. A sign-up is
  -- only unlinked; whether it still holds a spot is for the sign-up list to say.
  update public.registrations set status = 'withdrawn'
   where event_id = p_event_id and source = 'director' and status <> 'withdrawn' and not (entry_id = any (v_listed));
  update public.registrations set entry_id = null
   where event_id = p_event_id and source = 'signup' and entry_id is not null and not (id = any (v_linked));
end;
$$;

-- Runs after save_tournament stores the private copy (the full JSON), which
-- happens after the public copy, so both are there. Events saved before
-- private copies existed have only the public copy, which held everything.
create or replace function public.write_event_rows_on_save()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rev integer := (select rev from public.tournaments where id = new.id);
begin
  begin
    perform public.write_event_rows(
      new.id,
      coalesce(new.private, (select state from public.tournaments where id = new.id))
    );
    update public.tournament_keys set rows_rev = v_rev, rows_error = null
     where id = new.id and (rows_error is not null or rows_rev is distinct from v_rev);
  exception when others then
    -- Only the rows are rolled back. The save itself must never fail because of them.
    raise warning 'player rows for event % were not written: %', new.id, sqlerrm;
    update public.tournament_keys set rows_rev = v_rev, rows_error = left(sqlstate || ' ' || sqlerrm, 500)
     where id = new.id;
  end;
  return null;
end;
$$;

drop trigger if exists write_event_rows_on_save on public.tournament_keys;
create trigger write_event_rows_on_save
  after insert or update of private on public.tournament_keys
  for each row execute function public.write_event_rows_on_save();

revoke all on function public.write_event_rows(text, jsonb) from public, anon, authenticated;
revoke all on function public.write_event_rows_on_save() from public, anon, authenticated;
