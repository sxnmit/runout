-- Runout v3: player and registration rows written on every save.
-- Run 0001_tournaments.sql and 0002_signups.sql first, then this. Run this
-- again after running 0002 again, because it narrows 0002's sign-up functions.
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
--     anyone, by name or otherwise.
--   - A typed-in player who is taken off the list keeps their registration,
--     marked withdrawn. Nothing is deleted.
-- No money is stored here: whether someone has paid stays in the JSON.
--
-- The rows are written by a trigger when the private copy is stored, inside
-- the same transaction as the save but in a block of its own: if writing them
-- fails, only they are rolled back and the save goes through as before. Older
-- app versions keep calling save_tournament exactly as they do now.
--
-- Rows for events saved before this script are not written until each event is
-- saved again. Filling them in for past events is Sunny's call; when wanted,
-- run as the database owner:
--   select public.write_event_rows(t.id, coalesce(k.private, t.state))
--     from public.tournaments t join public.tournament_keys k on k.id = t.id;
-- Safe to run more than once.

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

-- Every registration made before this script came from the sign-up page.
alter table public.registrations add column if not exists source text not null default 'signup';
-- The player's id in the event JSON, while they are in the director's list.
alter table public.registrations add column if not exists entry_id text;
alter table public.registrations alter column phone drop not null;
alter table public.registrations drop constraint if exists registrations_source;
alter table public.registrations add constraint registrations_source check (
  (source = 'signup' and phone is not null) or source = 'director'
);
create unique index if not exists registrations_by_entry on public.registrations (event_id, entry_id);

-- ---------------------------------------------------------------------------
-- Writing the rows
-- ---------------------------------------------------------------------------

-- Brings one event's rows in line with its JSON. Safe to call any number of
-- times for the same JSON. Team events have no player list and are left alone.
create or replace function public.write_event_rows(p_event_id text, p_doc jsonb)
returns void
language plpgsql
security definer
set search_path = public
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
begin
  begin
    perform public.write_event_rows(
      new.id,
      coalesce(new.private, (select state from public.tournaments where id = new.id))
    );
  exception when others then
    -- Only the rows are rolled back. The save itself must never fail because of them.
    raise warning 'player rows for event % were not written: %', new.id, sqlerrm;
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

-- ---------------------------------------------------------------------------
-- The sign-up functions from 0002, narrowed to sign-ups. Typed-in players are
-- not sign-ups: they do not take a sign-up spot, do not show on the public
-- sign-up page, and do not appear in the director's sign-up list (where they
-- would be offered to add to the players a second time). Each body is 0002's
-- with only `source = 'signup'` added.
-- ---------------------------------------------------------------------------

create or replace function public.promote_waitlist(p_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  spots bigint;
begin
  select coalesce(s.cap, 1000000) - (select count(*) from public.registrations e where e.event_id = p_id and e.source = 'signup' and e.status = 'confirmed')
    into spots
    from public.signup_settings s where s.event_id = p_id;
  if spots is null or spots <= 0 then
    return;
  end if;
  update public.registrations set status = 'confirmed'
   where id in (
     select id from public.registrations
      where event_id = p_id and source = 'signup' and status = 'waitlisted'
      order by created_at, id
      limit spots
   );
end;
$$;

create or replace function public.signup_info(p_event_id text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'open', s.open,
    'cap', s.cap,
    'name', t.state ->> 'name',
    'date', t.state ->> 'date',
    'entryFee', t.state -> 'entryFee',
    'started', (t.state ->> 'status') is distinct from 'setup',
    'confirmed', coalesce((
      select jsonb_agg(e.name order by e.created_at, e.id)
        from public.registrations e where e.event_id = t.id and e.source = 'signup' and e.status = 'confirmed'
    ), '[]'::jsonb),
    'waitlisted', (select count(*) from public.registrations e where e.event_id = t.id and e.source = 'signup' and e.status = 'waitlisted')
  )
  from public.tournaments t
  join public.signup_settings s on s.event_id = t.id
  where t.id = p_event_id
$$;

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
  if p_event_id !~ '^[a-z0-9]{6,16}$' then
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
  select state into v_state from public.tournaments where id = p_event_id;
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

create or replace function public.load_registrations(p_id text, p_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.require_director(p_id, p_key);
  return jsonb_build_object(
    'open', coalesce((select s.open from public.signup_settings s where s.event_id = p_id), false),
    'cap', (select s.cap from public.signup_settings s where s.event_id = p_id),
    'registrations', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', e.id,
          'playerId', e.player_id,
          'name', e.name,
          'phone', e.phone,
          'email', e.email,
          'fargoId', e.fargo_id,
          'fargoRating', e.fargo_rating,
          'skill', e.skill,
          'status', e.status,
          'at', (extract(epoch from e.created_at) * 1000)::bigint
        ) order by e.created_at, e.id)
        from public.registrations e
       where e.event_id = p_id and e.source = 'signup'
    ), '[]'::jsonb)
  );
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
  if p_status not in ('confirmed', 'waitlisted', 'withdrawn') then
    raise exception 'bad status';
  end if;
  perform 1 from public.signup_settings where event_id = p_id for update;
  update public.registrations set status = p_status where id = p_registration_id and event_id = p_id and source = 'signup';
  if not found then
    raise exception 'no such registration';
  end if;
  -- Removing someone brings the next person in line off the waiting list.
  perform public.promote_waitlist(p_id);
end;
$$;

-- The same grants as 0002, stated again so running this script alone leaves them right.
revoke all on function public.promote_waitlist(text) from public, anon, authenticated;
revoke all on function public.signup_info(text) from public;
revoke all on function public.register_player(text, text, text, text, integer, integer, text) from public;
revoke all on function public.load_registrations(text, text) from public;
revoke all on function public.set_registration_status(text, text, uuid, text) from public;
grant execute on function public.signup_info(text) to anon, authenticated;
grant execute on function public.register_player(text, text, text, text, integer, integer, text) to anon, authenticated;
grant execute on function public.load_registrations(text, text) to anon, authenticated;
grant execute on function public.set_registration_status(text, text, uuid, text) to anon, authenticated;
