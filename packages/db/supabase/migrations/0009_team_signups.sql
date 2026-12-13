-- Runout v9: team sign-up. Run 0001 to 0008 first, then this.
--
-- A captain opens a team event's public page and asks for a spot for their
-- team. The request waits in a table of its own until the director adds it to
-- the event (as a team waiting on its deposit) or declines it. The public
-- function never writes into the event JSON: the director's device saves that
-- JSON with revisions, so a write from here would be refused or overwritten.
--
-- Two tables, neither readable or writable directly by the app's public key:
--   team_signup_settings one row per team event that takes sign-ups: open or closed
--   team_requests        one row per team that asked, with the captain's phone
--                        and email, which only the director sees
-- Everything goes through the functions below, the same way as player sign-up
-- in 0002_signups.sql, whose helpers (phone_key, require_director) these use.
-- Nothing here stores money: the fee and deposit stay in the event and are
-- marked paid on the director's team list.
-- Safe to run more than once.

create table if not exists public.team_signup_settings (
  event_id text primary key references public.tournaments (id) on delete cascade,
  open boolean not null default false
);

create table if not exists public.team_requests (
  id uuid primary key default gen_random_uuid(),
  event_id text not null references public.tournaments (id) on delete cascade,
  team_name text not null,
  captain_name text not null,
  captain_phone text not null,
  -- The phone in one canonical form (public.phone_key): one request per phone per event.
  phone_key text not null,
  email text,
  -- [{ "name": "...", "sl": 4 }, ...], as many as the event's team size.
  players jsonb not null,
  -- True when the field was full as the team asked, so it asked for the waiting list.
  waitlist boolean not null default false,
  status text not null default 'new' check (status in ('new', 'added', 'declined')),
  created_at timestamptz not null default now(),
  unique (event_id, phone_key)
);

create index if not exists team_requests_by_event on public.team_requests (event_id, created_at);

alter table public.team_signup_settings enable row level security;
alter table public.team_requests enable row level security;
-- No policies: these tables are only reachable from the functions below.
revoke all on public.team_signup_settings from anon, authenticated;
revoke all on public.team_requests from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Helpers, for the functions below only, revoked from anon and authenticated
-- by name after this block.
-- ---------------------------------------------------------------------------

-- A whole number field of the event's public copy, or null when it is missing,
-- not a number, or outside min..max. The copy is whatever the director's app
-- published, so nothing here trusts its shape.
create or replace function public.team_event_number(p_state jsonb, p_field text, p_min integer, p_max integer)
returns integer
language sql
immutable
as $$
  -- The text is read as a number only once it is known to be one.
  select case when n between p_min and p_max and n = trunc(n) then n::integer end
  from (select case when jsonb_typeof(p_state -> p_field) = 'number' then (p_state ->> p_field)::numeric end as n) v
$$;

-- Spots left, as the public page counts them: the team cap minus the teams
-- whose deposit is in (the published copy marks those "secured").
create or replace function public.team_spots_left(p_state jsonb)
returns integer
language sql
immutable
as $$
  select greatest(0, coalesce(public.team_event_number(p_state, 'maxTeams', 0, 1000), 0) - (
    select count(*)::integer
      from jsonb_array_elements(case when jsonb_typeof(p_state -> 'teams') = 'array' then p_state -> 'teams' else '[]'::jsonb end) t
     where jsonb_typeof(t) = 'object' and t ->> 'secured' = 'true'
  ))
$$;

revoke all on function public.team_event_number(jsonb, text, integer, integer) from public, anon, authenticated;
revoke all on function public.team_spots_left(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- What the public sees: the event, whether sign-ups are open, spots left, and
-- the names of teams waiting for the host. Never a phone, email or captain.
-- ---------------------------------------------------------------------------

create or replace function public.team_signup_info(p_event_id text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'open', s.open,
    'name', t.state ->> 'name',
    'date', t.state ->> 'date',
    'spotsLeft', public.team_spots_left(t.state),
    'requested', coalesce((
      select jsonb_agg(r.team_name order by r.created_at, r.id)
        from public.team_requests r where r.event_id = t.id and r.status = 'new'
    ), '[]'::jsonb)
  )
  from public.tournaments t
  join public.team_signup_settings s on s.event_id = t.id
  where t.id = p_event_id and t.state ->> 'kind' = 'team'
$$;

-- ---------------------------------------------------------------------------
-- Asking for a spot. Open to anyone, so every input is checked here.
-- ---------------------------------------------------------------------------

create or replace function public.register_team(
  p_event_id text,
  p_team_name text,
  p_captain_name text,
  p_captain_phone text,
  p_email text default null,
  p_players jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_team text := btrim(coalesce(p_team_name, ''));
  v_captain text := btrim(coalesce(p_captain_name, ''));
  v_phone text := btrim(coalesce(p_captain_phone, ''));
  v_email text := nullif(btrim(coalesce(p_email, '')), '');
  v_digits integer := length(regexp_replace(v_phone, '\D', '', 'g'));
  v_settings public.team_signup_settings%rowtype;
  v_state jsonb;
  v_size integer;
  v_cap integer;
  v_player jsonb;
  v_name text;
  v_sl numeric;
  v_names text[] := '{}';
  v_players jsonb := '[]'::jsonb;
  v_total integer := 0;
  v_i integer := 0;
  v_waitlist boolean;
begin
  if p_event_id !~ '^[a-z0-9]{6,16}$' then
    raise exception 'no such event';
  end if;
  if v_team = '' or length(v_team) > 60 then
    raise exception 'enter your team''s name';
  end if;
  if v_captain = '' or length(v_captain) > 60 then
    raise exception 'enter the captain''s name';
  end if;
  if not (v_phone ~ '^[0-9 ()+.-]+$' and length(v_phone) <= 30 and v_digits between 10 and 15) then
    raise exception 'enter a phone number the host can reach the captain on';
  end if;
  if v_email is not null and not (v_email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' and length(v_email) <= 120) then
    raise exception 'that does not look like an email address';
  end if;

  -- Locking the settings row makes two teams asking at once take turns.
  select * into v_settings from public.team_signup_settings where event_id = p_event_id for update;
  if not found then
    raise exception 'sign-ups are not open for this event';
  end if;
  if not v_settings.open then
    raise exception 'sign-ups are closed';
  end if;
  select state into v_state from public.tournaments where id = p_event_id;
  v_size := public.team_event_number(v_state, 'teamSize', 1, 20);
  v_cap := public.team_event_number(v_state, 'slCap', 1, 1000);
  if (v_state ->> 'kind') is distinct from 'team' or v_size is null or v_cap is null then
    raise exception 'this event does not take team sign-ups';
  end if;

  if jsonb_typeof(p_players) is distinct from 'array' or jsonb_array_length(p_players) <> v_size then
    raise exception 'a team needs exactly % players', v_size;
  end if;
  for v_player in select value from jsonb_array_elements(p_players) loop
    v_i := v_i + 1;
    v_name := case when jsonb_typeof(v_player -> 'name') = 'string' then btrim(v_player ->> 'name') else '' end;
    if v_name = '' then
      raise exception 'player % needs a name', v_i;
    end if;
    if length(v_name) > 60 then
      raise exception 'player %''s name is too long', v_i;
    end if;
    v_sl := case when jsonb_typeof(v_player -> 'sl') = 'number' then (v_player ->> 'sl')::numeric end;
    if v_sl is null or v_sl <> trunc(v_sl) or v_sl not between 1 and 9 then
      raise exception 'player % needs a skill level from 1 to 9', v_i;
    end if;
    if lower(v_name) = any (v_names) then
      raise exception '% is listed twice', v_name;
    end if;
    v_names := v_names || lower(v_name);
    v_total := v_total + v_sl::integer;
    v_players := v_players || jsonb_build_array(jsonb_build_object('name', v_name, 'sl', v_sl::integer));
  end loop;
  if v_total > v_cap then
    raise exception 'combined skill level is %. The cap is %', v_total, v_cap;
  end if;

  if (select count(*) from public.team_requests where event_id = p_event_id) >= 200 then
    raise exception 'this event has reached its sign-up limit';
  end if;

  -- One request per phone. Whoever typed this phone may not be its owner, so
  -- the answer says only that it has already asked, never how that went.
  if exists (select 1 from public.team_requests where event_id = p_event_id and phone_key = public.phone_key(v_phone)) then
    return jsonb_build_object('status', 'listed');
  end if;

  -- A name the director could not add: one already on the board, or asked for.
  if exists (
    select 1 from jsonb_array_elements(case when jsonb_typeof(v_state -> 'teams') = 'array' then v_state -> 'teams' else '[]'::jsonb end) t
     where jsonb_typeof(t) = 'object' and lower(btrim(t ->> 'name')) = lower(v_team)
  ) or exists (
    select 1 from public.team_requests
     where event_id = p_event_id and status <> 'declined' and lower(team_name) = lower(v_team)
  ) then
    raise exception 'another team already has that name';
  end if;

  v_waitlist := public.team_spots_left(v_state) = 0;
  insert into public.team_requests (event_id, team_name, captain_name, captain_phone, phone_key, email, players, waitlist)
  values (p_event_id, v_team, v_captain, v_phone, public.phone_key(v_phone), v_email, v_players, v_waitlist);
  return jsonb_build_object('status', case when v_waitlist then 'waitlisted' else 'requested' end);
end;
$$;

-- ---------------------------------------------------------------------------
-- The director's side. All of these need the event's key.
-- ---------------------------------------------------------------------------

create or replace function public.set_team_signup(p_id text, p_key text, p_open boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.require_director(p_id, p_key);
  if (select state ->> 'kind' from public.tournaments where id = p_id) is distinct from 'team' then
    raise exception 'team sign-ups are for team events';
  end if;
  insert into public.team_signup_settings (event_id, open)
  values (p_id, coalesce(p_open, false))
  on conflict (event_id) do update set open = excluded.open;
  return public.team_signup_info(p_id);
end;
$$;

create or replace function public.load_team_requests(p_id text, p_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.require_director(p_id, p_key);
  return jsonb_build_object(
    'open', coalesce((select s.open from public.team_signup_settings s where s.event_id = p_id), false),
    'requests', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', r.id,
          'teamName', r.team_name,
          'captainName', r.captain_name,
          'phone', r.captain_phone,
          'email', r.email,
          'players', r.players,
          'waitlist', r.waitlist,
          'status', r.status,
          'at', (extract(epoch from r.created_at) * 1000)::bigint
        ) order by r.created_at, r.id)
        from public.team_requests r
       where r.event_id = p_id
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.set_team_request_status(p_id text, p_key text, p_request_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.require_director(p_id, p_key);
  if p_status not in ('new', 'added', 'declined') then
    raise exception 'bad status';
  end if;
  update public.team_requests set status = p_status where id = p_request_id and event_id = p_id;
  if not found then
    raise exception 'no such request';
  end if;
end;
$$;

revoke all on function public.team_signup_info(text) from public;
revoke all on function public.register_team(text, text, text, text, text, jsonb) from public;
revoke all on function public.set_team_signup(text, text, boolean) from public;
revoke all on function public.load_team_requests(text, text) from public;
revoke all on function public.set_team_request_status(text, text, uuid, text) from public;
grant execute on function public.team_signup_info(text) to anon, authenticated;
grant execute on function public.register_team(text, text, text, text, text, jsonb) to anon, authenticated;
grant execute on function public.set_team_signup(text, text, boolean) to anon, authenticated;
grant execute on function public.load_team_requests(text, text) to anon, authenticated;
grant execute on function public.set_team_request_status(text, text, uuid, text) to anon, authenticated;
