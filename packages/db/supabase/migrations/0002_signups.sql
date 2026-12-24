-- Runout v2: player sign-up. Run 0001_tournaments.sql first, then this.
--
-- Three tables, none readable or writable directly by the app's public key:
--   players         one row per person, found again by their phone
--   registrations   one row per player per event, with a status and the
--                   phone, email and Fargo ID as typed for that event
--   signup_settings one row per event that takes sign-ups: open or closed, and a cap
-- Everything goes through the functions below. The public can read a short
-- summary (names only) and sign up. Phone, email and Fargo ID come back only
-- with the director's key. Nothing here stores money: the entry fee stays in
-- the event and payment is marked on the director's player list.
-- Safe to run more than once.

-- PR #17's earlier version of this script made a players table keyed by a
-- contact column, and an entries table. "create table if not exists" would
-- leave that players table as it is and sign-up would fail later, on the night.
-- Stop here instead, before this script changes anything.
do $$
begin
  if to_regclass('public.players') is not null and not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'players' and column_name = 'phone_key'
  ) then
    raise exception 'public.players was made by an earlier sign-up script and has no phone_key column. '
      'Move or drop public.players and public.entries (after saving anything in them you want to keep), then run this script again.';
  end if;
end $$;

create table if not exists public.players (
  id uuid primary key default gen_random_uuid(),
  -- The name, phone and email the person first signed up with. Each
  -- registration keeps what was typed for it.
  name text not null,
  phone text not null,
  -- The phone in one canonical form (public.phone_key), so one person is one row.
  phone_key text not null unique,
  email text,
  created_at timestamptz not null default now()
);

create table if not exists public.signup_settings (
  event_id text primary key references public.tournaments (id) on delete cascade,
  open boolean not null default false,
  cap integer check (cap is null or cap between 1 and 200)
);

create table if not exists public.registrations (
  id uuid primary key default gen_random_uuid(),
  event_id text not null references public.tournaments (id) on delete cascade,
  player_id uuid not null references public.players (id),
  name text not null,
  phone text not null,
  email text,
  fargo_id text,
  fargo_rating integer,
  skill integer,
  status text not null check (status in ('confirmed', 'waitlisted', 'withdrawn')),
  created_at timestamptz not null default now(),
  unique (event_id, player_id)
);

-- For databases that ran this script before the Fargo ID moved onto the registration.
alter table public.registrations add column if not exists fargo_id text;

-- Where a registration came from. Every row this script writes is a sign-up
-- ('signup'); 0003_save_rows.sql adds players the director typed in
-- ('director'). Those are not sign-ups, so every function below counts, lists
-- and changes sign-ups only. The filter lives here, in this script's own
-- functions, so running this script again on its own can never widen them.
-- Rows that were there before this column were all sign-ups.
alter table public.registrations add column if not exists source text not null default 'signup';

create index if not exists registrations_by_event on public.registrations (event_id, created_at);

alter table public.players enable row level security;
alter table public.signup_settings enable row level security;
alter table public.registrations enable row level security;
-- No policies: these tables are only reachable from the functions below.
revoke all on public.players from anon, authenticated;
revoke all on public.signup_settings from anon, authenticated;
revoke all on public.registrations from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Helpers, for the functions below only. Supabase grants every new function in
-- public to anon and authenticated by default, so they are revoked from both
-- by name after this block, not only from public.
-- ---------------------------------------------------------------------------

-- The same person typing "(416) 555-0199" and "+1 416 555 0199" is one player.
-- Matches phoneKey in packages/domain/src/signup.ts.
create or replace function public.phone_key(p_phone text)
returns text
language sql
immutable
as $$
  select case
    when length(d) = 11 and left(d, 1) = '1' then substr(d, 2)
    else d
  end
  from (select regexp_replace(p_phone, '\D', '', 'g') as d) s
$$;

create or replace function public.require_director(p_id text, p_key text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_key is null or not exists (
    select 1 from public.tournament_keys
     where id = p_id and key_hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex')
  ) then
    raise exception 'wrong key';
  end if;
end;
$$;

-- Moves people off the waiting list, oldest first, while there are spots.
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

revoke all on function public.phone_key(text) from public, anon, authenticated;
revoke all on function public.require_director(text, text) from public, anon, authenticated;
revoke all on function public.promote_waitlist(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- What the public sees: the event, whether sign-ups are open, and names only.
-- ---------------------------------------------------------------------------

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

-- ---------------------------------------------------------------------------
-- Signing up. Open to anyone, so every input is checked here.
-- ---------------------------------------------------------------------------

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

-- ---------------------------------------------------------------------------
-- The director's side. All of these need the event's key.
-- ---------------------------------------------------------------------------

create or replace function public.set_signup(p_id text, p_key text, p_open boolean, p_cap integer default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.require_director(p_id, p_key);
  if (select state ->> 'kind' from public.tournaments where id = p_id) = 'team' then
    raise exception 'sign-ups are for single-player events';
  end if;
  if p_cap is not null and p_cap not between 1 and 200 then
    raise exception 'spots must be between 1 and 200';
  end if;
  insert into public.signup_settings (event_id, open, cap)
  values (p_id, coalesce(p_open, false), p_cap)
  on conflict (event_id) do update set open = excluded.open, cap = excluded.cap;
  -- Raising the cap lets people off the waiting list.
  perform public.promote_waitlist(p_id);
  return public.signup_info(p_id);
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
  if p_status is null or p_status not in ('confirmed', 'waitlisted', 'withdrawn') then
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

revoke all on function public.signup_info(text) from public;
revoke all on function public.register_player(text, text, text, text, integer, integer, text) from public;
revoke all on function public.set_signup(text, text, boolean, integer) from public;
revoke all on function public.load_registrations(text, text) from public;
revoke all on function public.set_registration_status(text, text, uuid, text) from public;
grant execute on function public.signup_info(text) to anon, authenticated;
grant execute on function public.register_player(text, text, text, text, integer, integer, text) to anon, authenticated;
grant execute on function public.set_signup(text, text, boolean, integer) to anon, authenticated;
grant execute on function public.load_registrations(text, text) to anon, authenticated;
grant execute on function public.set_registration_status(text, text, uuid, text) to anon, authenticated;
