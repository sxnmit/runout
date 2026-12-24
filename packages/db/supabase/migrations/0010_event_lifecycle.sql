-- Runout v10: deleting an event, and refusing sign-ups for a cancelled one.
-- Run the scripts numbered below it first, then this, in number order (some
-- numbers may still be waiting on open pull requests; the staging job applies
-- them in number order as they land). Whenever any of them changes, run all of
-- them again in number order. Safe to run more than once. It needs nothing
-- from 0012 and up: the server's role (0012) reaches the triggers below
-- through its own grants, and they run as their owner.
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
--   three triggers          no event comes back under a deleted id; no sign-up
--                           is taken for a cancelled event; a sign-up keeps
--                           its person when another event is deleted under it.
--   register_player and     0002's, with one more lock each: the event row
--   set_registration_status before any registration row (see "One lock
--                           order" below).
--   two indexes             on games (winner) and games (breaker), so a delete
--                           doesn't read every rack of every event.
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
--
-- Locks, so a delete and a sign-up never wait on each other in a circle: every
-- function here takes an event's signup_settings row before its tournaments
-- row, the order register_player (0002) takes them in. delete_event also takes
-- the event's team_signup_settings row (0009), when that table exists, before
-- tournaments, the order register_team takes them in. And every way a
-- sign-up comes back takes the tournaments row before the registration row,
-- the order a save takes them in (see "One lock order" below).
--
-- One race is handled on the sign-up side: a person a delete removes (they had
-- signed up for that event only) may at that moment be signing up for another
-- event, already found by phone but not yet on its list. The sign-up then adds
-- them again from what they typed (relink_signup_player below) instead of
-- failing. The old row held only what they typed for the deleted event, which
-- is meant to go with it.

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
declare
  v_state jsonb;
begin
  if new.source = 'signup' and new.status <> 'withdrawn'
     and (tg_op = 'INSERT' or old.status = 'withdrawn') then
    -- For share: a cancel being saved right now holds the row, so this waits
    -- for it and then reads the cancelled copy, rather than the one before.
    -- The row is locked first and checked after, because a lock only waits
    -- for rows its condition picks out in the copy it started from.
    -- Every way back already holds this lock by now (see "One lock order"
    -- below), so taking it here never comes after the registration row's.
    select state into v_state from public.tournaments where id = new.event_id for share;
    if jsonb_typeof(v_state -> 'cancelled') = 'object' then
      raise exception 'this event was cancelled';
    end if;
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
-- One lock order for a sign-up coming back
-- ---------------------------------------------------------------------------

-- The trigger above takes the event row when a withdrawn sign-up comes back.
-- By then the caller has already locked that registration row, while a save
-- takes the event row first and then writes registration rows (0003 unlinks a
-- sign-up the director dropped from the list). A rejoin and a save dropping
-- the same player would each hold what the other waits for, and Postgres
-- would roll one back (40P01): the save's player rows, or the sign-up.
--
-- So every way back takes the event row for share right after the sign-up
-- settings row and before any registration row: settings, then event, then
-- registrations. A save takes the event row and then registrations, and
-- delete_event takes settings, then the event, so the order is the same
-- everywhere. The server's routes do the same in packages/db/src/store.ts
-- (withSignupLocked, and lockSettings and putSettings for the director). The
-- trigger's own lock is then one this transaction already holds.
--
-- The two old functions below are 0002's, word for word, except for that one
-- lock each (a test compares them). They are here, not in 0002, so a database
-- that already has 0002 (staging) gets them by running this script alone.
-- create or replace keeps 0002's grants. When 0002's copy of either changes,
-- change this one the same way.

create or replace function public.register_player(
  p_event_id text,
  p_name text,
  p_phone text,
  p_email text default null,
  p_fargo_rating integer default null,
  p_skill integer default null,
  p_fargo_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_phone text := btrim(coalesce(p_phone, ''));
  v_email text := nullif(btrim(coalesce(p_email, '')), '');
  v_fargo_id text := nullif(btrim(coalesce(p_fargo_id, '')), '');
  v_digits integer := length(regexp_replace(v_phone, '\D', '', 'g'));
  v_settings public.signup_settings%rowtype;
  v_state jsonb;
  v_player uuid;
  v_registration public.registrations%rowtype;
  v_had_registration boolean;
  v_confirmed bigint;
  v_status text;
begin
  -- An if on a null comparison does not raise, so a null id is refused by name (#156).
  if p_event_id is null or p_event_id !~ '^[a-z0-9]{6,16}$' then
    raise exception 'no such event';
  end if;
  if v_name = '' or length(v_name) > 60 then
    raise exception 'enter your name';
  end if;
  if not (v_phone ~ '^[0-9 ()+.-]+$' and length(v_phone) <= 30 and v_digits between 10 and 15) then
    raise exception 'enter a phone number the host can reach you on';
  end if;
  if v_email is not null and not (v_email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' and length(v_email) <= 120) then
    raise exception 'that does not look like an email address';
  end if;
  if p_fargo_rating is not null and p_fargo_rating not between 100 and 999 then
    raise exception 'a Fargo rating is a number from 100 to 999';
  end if;
  if p_skill is not null and p_skill not between 1 and 9 then
    raise exception 'a league skill level is a number from 1 to 9';
  end if;
  if v_fargo_id is not null and v_fargo_id !~ '^[0-9]{1,12}$' then
    raise exception 'a Fargo ID is made of digits only';
  end if;

  -- Locking the settings row makes two people signing up for the last spot take turns.
  select * into v_settings from public.signup_settings where event_id = p_event_id for update;
  if not found then
    raise exception 'sign-ups are not open for this event';
  end if;
  if not v_settings.open then
    raise exception 'sign-ups are closed';
  end if;
  -- 0010: the event row, for share, before any registration row (see above).
  select state into v_state from public.tournaments where id = p_event_id for share;
  if (v_state ->> 'status') is distinct from 'setup' then
    raise exception 'this tournament has already started';
  end if;
  if (select count(*) from public.registrations where event_id = p_event_id and source = 'signup') >= 400 then
    raise exception 'this event has reached its sign-up limit';
  end if;

  -- A returning player is found by phone. Anyone can type any phone, so a
  -- later sign-up never changes the player row. Everything typed this time,
  -- the Fargo ID included, is kept on the registration for the director to see.
  insert into public.players (name, phone, phone_key, email)
  values (v_name, v_phone, public.phone_key(v_phone), v_email)
  on conflict (phone_key) do nothing
  returning id into v_player;
  if v_player is null then
    select id into v_player from public.players where phone_key = public.phone_key(v_phone);
  end if;

  select * into v_registration from public.registrations
   where event_id = p_event_id and player_id = v_player and source = 'signup' for update;
  v_had_registration := found;
  if v_had_registration and v_registration.status <> 'withdrawn' then
    -- Whoever typed this phone may not be its owner, so the answer says only
    -- that the number is on the list, never whether it has a spot. That much
    -- anyone can already tell from the public summary: a sign-up that adds
    -- nobody to it was a number already on the list.
    return jsonb_build_object('status', 'listed');
  end if;

  select count(*) into v_confirmed from public.registrations where event_id = p_event_id and source = 'signup' and status = 'confirmed';
  v_status := case when v_settings.cap is null or v_confirmed < v_settings.cap then 'confirmed' else 'waitlisted' end;

  if v_had_registration then
    -- Coming back after withdrawing puts them at the back of the line.
    update public.registrations
       set status = v_status, name = v_name, phone = v_phone, email = v_email,
           fargo_id = v_fargo_id, fargo_rating = p_fargo_rating, skill = p_skill, created_at = now()
     where id = v_registration.id;
  else
    insert into public.registrations (event_id, player_id, name, phone, email, fargo_id, fargo_rating, skill, status)
    values (p_event_id, v_player, v_name, v_phone, v_email, v_fargo_id, p_fargo_rating, p_skill, v_status);
  end if;
  return jsonb_build_object('status', v_status);
end;
$$;

create or replace function public.set_registration_status(p_id text, p_key text, p_registration_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.require_director(p_id, p_key);
  if p_status is null or p_status not in ('confirmed', 'waitlisted', 'withdrawn') then
    raise exception 'bad status';
  end if;
  perform 1 from public.signup_settings where event_id = p_id for update;
  -- 0010: the event row, for share, before the registration row (see above).
  perform 1 from public.tournaments where id = p_id for share;
  update public.registrations set status = p_status where id = p_registration_id and event_id = p_id and source = 'signup';
  if not found then
    raise exception 'no such registration';
  end if;
  -- Removing someone brings the next person in line off the waiting list.
  perform public.promote_waitlist(p_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- A sign-up arriving while another event is deleted
-- ---------------------------------------------------------------------------

-- register_player (0002) finds a returning person by phone, then adds their
-- sign-up. If delete_event removed that person in between (their only other
-- sign-up was for the event being deleted), the sign-up would fail on its
-- foreign key. This holds the person's row until the sign-up commits, so a
-- delete that comes after keeps them, and adds them again from what they just
-- typed if a delete got there first.
create or replace function public.relink_signup_player()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_player uuid;
begin
  if new.source <> 'signup' then
    return new;
  end if;
  perform 1 from public.players where id = new.player_id for key share;
  if found then
    return new;
  end if;
  insert into public.players (name, phone, phone_key, email)
  values (new.name, new.phone, public.phone_key(new.phone), new.email)
  on conflict (phone_key) do nothing
  returning id into v_player;
  if v_player is null then
    select id into v_player from public.players where phone_key = public.phone_key(new.phone);
  end if;
  new.player_id := v_player;
  return new;
end;
$$;

drop trigger if exists relink_signup_player on public.registrations;
create trigger relink_signup_player
  before insert on public.registrations
  for each row execute function public.relink_signup_player();

revoke all on function public.relink_signup_player() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Indexes a delete needs
-- ---------------------------------------------------------------------------

-- Removing a player makes Postgres check that no rack names them as winner or
-- breaker. Without these, that check reads every game of every event, twice
-- per player, and a big event's delete runs past the database's time limit.
-- The columns are 0004's; the indexes live here because the delete is what
-- needs them.
create index if not exists games_by_winner on public.games (winner);
create index if not exists games_by_breaker on public.games (breaker);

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

  -- Sign-ups take turns on this row (0002), so none can land half way through.
  -- It comes first because register_player takes it first: the other order
  -- deadlocks with a sign-up arriving at the same moment.
  perform 1 from public.signup_settings where event_id = p_id for update;
  -- Team sign-ups take turns on their own settings row (team_signup_settings,
  -- 0009) and then touch the event row, so that row comes before tournaments
  -- too. Without it, the cascade below waits on a team sign-up that is itself
  -- waiting on this delete's tournaments lock. Looked up by name because this
  -- script may run on a database where 0009 hasn't made the table yet.
  if to_regclass('public.team_signup_settings') is not null then
    execute 'select 1 from public.team_signup_settings where event_id = $1 for update' using p_id;
  end if;
  -- Wait for a save in progress to finish, and hold off the next one.
  perform 1 from public.tournaments where id = p_id for update;

  select coalesce(array_agg(distinct player_id), '{}') into v_players
    from public.registrations where event_id = p_id and source = 'signup';

  insert into public.deleted_events (id) values (p_id) on conflict (id) do nothing;
  -- Matches (and so their games) go first. A rack can name a typed-in player
  -- as winner or breaker, and the tournament's cascade would otherwise check
  -- that before the rack is gone and refuse the whole delete.
  delete from public.matches where event_id = p_id;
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
