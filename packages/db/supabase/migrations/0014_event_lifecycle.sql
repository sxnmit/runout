-- Runout v14: deleting an event, and refusing sign-ups for a cancelled one.
-- Run 0001 to 0013 first, then this. Whenever any of them changes, run all of
-- them again in number order. Safe to run more than once.
--
-- Cancelling is not stored here: it is a field in the event JSON
-- (`cancelled`), set on the director's device like every other change and
-- published with the public copy, so it works offline and Undo takes it back.
-- This script only makes the database act on it.
--
-- What this adds:
--   deleted_events          one row per deleted event: its id and when. No
--                           name, no players, nothing private. It is what stops
--                           a phone that was offline from publishing a deleted
--                           event again, and what lets a public link say "this
--                           event no longer exists" rather than "not published yet".
--   delete_event(id, key)   the director deletes an event. Needs the key.
--   event_deleted(id)       true when an event was deleted. Anyone may ask.
--   two triggers            no event comes back under a deleted id; no sign-up
--                           is taken for a cancelled event.
--
-- What a delete removes, in one transaction: the event row and, through the
-- foreign keys that cascade from it, its key and private copy
-- (tournament_keys), sign-up settings and every registration with its phone,
-- email and Fargo ID (0002), the players typed in for it (0003), its matches
-- and games (0004), and any table a later script hangs off the event with
-- `on delete cascade` (team requests, 0009). A player found by phone who signed
-- up for no other event is removed too, so their phone and email go with the
-- event. A player who signed up for another event keeps their row: it belongs
-- to that event as much as this one.
-- There is no undo: the point of a delete is that the phone numbers are gone.
-- Cancelling is the step a director can take back.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.deleted_events (
  id text primary key,
  deleted_at timestamptz not null default now()
);

alter table public.deleted_events enable row level security;
-- No policies: read through event_deleted() only, so nobody can list them.
revoke all on public.deleted_events from anon, authenticated;

-- ---------------------------------------------------------------------------
-- No event comes back under a deleted id
-- ---------------------------------------------------------------------------

-- save_tournament creates an event the first time it sees an id. A phone that
-- was offline when the event was deleted would otherwise publish it again,
-- sign-up page and all, the moment it reconnects. The app reads this message
-- and tells that director the event was deleted.
create or replace function public.refuse_deleted_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.deleted_events where id = new.id) then
    raise exception 'this event was deleted';
  end if;
  return new;
end;
$$;

drop trigger if exists refuse_deleted_event on public.tournaments;
create trigger refuse_deleted_event
  before insert on public.tournaments
  for each row execute function public.refuse_deleted_event();

revoke all on function public.refuse_deleted_event() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- No sign-up for a cancelled event
-- ---------------------------------------------------------------------------

-- A trigger rather than a change to register_player (0002), so 0002 stays as
-- it is and anything else that adds a sign-up is held to the same rule. It
-- reads the published copy, as register_player does for "already started".
-- Only a new place on the list is refused: a new sign-up, or a withdrawn one
-- coming back. Withdrawing still works while cancelled, and so does moving
-- the waiting list up, which a withdrawal does by itself.
create or replace function public.refuse_signup_when_cancelled()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.source = 'signup' and new.status <> 'withdrawn'
     and (tg_op = 'INSERT' or old.status = 'withdrawn')
     and exists (
       select 1 from public.tournaments
        where id = new.event_id and jsonb_typeof(state -> 'cancelled') = 'object'
     ) then
    raise exception 'this event was cancelled';
  end if;
  return new;
end;
$$;

drop trigger if exists refuse_signup_when_cancelled on public.registrations;
create trigger refuse_signup_when_cancelled
  before insert or update of status on public.registrations
  for each row execute function public.refuse_signup_when_cancelled();

revoke all on function public.refuse_signup_when_cancelled() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Deleting
-- ---------------------------------------------------------------------------

create or replace function public.delete_event(p_id text, p_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hash text;
  v_players uuid[];
  v_player uuid;
begin
  if p_id is null or p_id !~ '^[a-z0-9]{6,16}$' then
    raise exception 'no such event';
  end if;

  select key_hash into v_hash from public.tournament_keys where id = p_id;
  if v_hash is null then
    -- Asked again after the first answer was lost on the way back: done already.
    if exists (select 1 from public.deleted_events where id = p_id) then
      return jsonb_build_object('status', 'deleted');
    end if;
    raise exception 'no such event';
  end if;
  if p_key is null or v_hash <> encode(sha256(convert_to(p_key, 'UTF8')), 'hex') then
    raise exception 'wrong key';
  end if;

  -- Wait for a save in progress to finish, and hold off the next one.
  perform 1 from public.tournaments where id = p_id for update;
  -- Sign-ups take turns on this row (0002), so none can land half way through.
  perform 1 from public.signup_settings where event_id = p_id for update;

  select coalesce(array_agg(distinct player_id), '{}') into v_players
    from public.registrations where event_id = p_id and source = 'signup';

  insert into public.deleted_events (id) values (p_id) on conflict (id) do nothing;
  delete from public.tournaments where id = p_id;

  -- People found by phone who are on no other event's list.
  foreach v_player in array v_players loop
    begin
      delete from public.players p
       where p.id = v_player
         and not exists (select 1 from public.registrations r where r.player_id = p.id);
    exception when foreign_key_violation then
      -- Something else still points at this person (a later table). Keep them.
      null;
    end;
  end loop;

  return jsonb_build_object('status', 'deleted');
end;
$$;

create or replace function public.event_deleted(p_id text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.deleted_events where id = p_id)
$$;

revoke all on function public.delete_event(text, text) from public;
revoke all on function public.event_deleted(text) from public;
grant execute on function public.delete_event(text, text) to anon, authenticated;
grant execute on function public.event_deleted(text) to anon, authenticated;
