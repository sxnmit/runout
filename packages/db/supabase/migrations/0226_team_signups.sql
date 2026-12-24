-- Runout: team sign-up (PR #80). Written as 0009 on Dec 13 and renumbered to
-- 0226 on Dec 24, when it was brought up to date with dev; staging never ran
-- the old 0009. It needs 0002 (phone_key, require_director) and 0010 (cancel
-- and delete): a cancelled event takes no new team requests and no restores,
-- as 0010 refuses new player sign-ups, and delete_event (0010) already locks
-- team_signup_settings before tournaments, the order these functions take.
--
-- A captain opens a team event's public page and asks for a spot for their
-- team. The request waits in a table of its own until the director adds it to
-- the event (as a team waiting on its deposit) or declines it. A declined
-- request can be restored by the director, and its captain can ask again. The
-- public function never writes into the event JSON: the director's device
-- saves that JSON with revisions, so a write from here would be refused or
-- overwritten.
--
-- Two tables, neither readable or writable directly by the app's public key:
--   team_signup_settings one row per team event that takes sign-ups: open or closed
--   team_requests        one row per captain's phone that asked, with the
--                        phone and email, which only the director sees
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
  -- True when the field was full as the team asked, so it was told it is on the
  -- waiting list. The director's list works out the waiting list afresh on
  -- every read (load_team_requests), since deposits change after this.
  waitlist boolean not null default false,
  status text not null default 'new' check (status in ('new', 'added', 'declined')),
  created_at timestamptz not null default now(),
  unique (event_id, phone_key)
);

-- When the status last changed. An added request holds its team name and
-- players until the director's next save of the event, which carries the team
-- (team_holders below).
alter table public.team_requests add column if not exists status_at timestamptz not null default now();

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

-- A name as it is stored: runs of spaces, tabs, line breaks and the Unicode
-- spaces become one space, then the ends are trimmed. Matches cleanName in
-- packages/domain/src/team-signup.ts, which lists the same characters.
create or replace function public.team_clean_name(p_name text)
returns text
language sql
immutable
as $$
  select btrim(regexp_replace(coalesce(p_name, ''), '[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+', ' ', 'g'), ' ')
$$;

-- True when a cleaned name holds a control character or a mark that reorders
-- or hides text (bidi overrides and isolates, zero-width space, byte-order
-- mark). On a public page those can make one name look like another. Matches
-- hasHiddenCharacters in packages/domain/src/team-signup.ts.
create or replace function public.team_name_hidden(p_name text)
returns boolean
language sql
immutable
as $$
  select p_name ~ '[\u0001-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]'
$$;

-- The teams whose name and players a request may not reuse: every team on the
-- published board (the public copy leaves out withdrawn teams), every request
-- waiting for the host, and every added request the director has not saved
-- the event since adding (its team may not be on the board yet). Once the
-- director saves without it, say after withdrawing the team, its name and
-- players are free again. `p_skip` leaves out one request: the one being
-- restored or asked again.
create or replace function public.team_holders(p_event_id text, p_skip uuid)
returns table (team text, players jsonb)
language sql
stable
as $$
  select public.team_clean_name(t ->> 'name'),
         case when jsonb_typeof(t -> 'players') = 'array' then t -> 'players' else '[]'::jsonb end
    from public.tournaments e,
         jsonb_array_elements(case when jsonb_typeof(e.state -> 'teams') = 'array' then e.state -> 'teams' else '[]'::jsonb end) t
   where e.id = p_event_id and jsonb_typeof(t) = 'object' and jsonb_typeof(t -> 'name') = 'string'
  union all
  select r.team_name, r.players
    from public.team_requests r
    join public.tournaments e on e.id = r.event_id
   where r.event_id = p_event_id
     and r.id is distinct from p_skip
     and (r.status = 'new' or (r.status = 'added' and e.updated_at <= r.status_at))
$$;

-- Why the director could not add this team, or null: its name is taken, or one
-- of its players is already on another team. Same rule as validateTeam in
-- packages/domain/src/teams.ts, which the director's Add runs. `p_team` and the
-- players' names must already be cleaned (team_clean_name).
create or replace function public.team_conflict(p_event_id text, p_team text, p_players jsonb, p_skip uuid)
returns text
language sql
stable
as $$
  select coalesce(
    (select 'another team already has that name'
       from public.team_holders(p_event_id, p_skip) h
      where lower(h.team) = lower(p_team)
      limit 1),
    (select format('%s is already on %s', mine.value ->> 'name', h.team)
       from jsonb_array_elements(p_players) with ordinality mine(value, n)
       join public.team_holders(p_event_id, p_skip) h on true
       join lateral jsonb_array_elements(h.players) theirs(value) on true
      where jsonb_typeof(theirs.value -> 'name') = 'string'
        and lower(public.team_clean_name(theirs.value ->> 'name')) = lower(mine.value ->> 'name')
      order by mine.n, h.team
      limit 1)
  )
$$;

revoke all on function public.team_event_number(jsonb, text, integer, integer) from public, anon, authenticated;
revoke all on function public.team_spots_left(jsonb) from public, anon, authenticated;
revoke all on function public.team_clean_name(text) from public, anon, authenticated;
revoke all on function public.team_name_hidden(text) from public, anon, authenticated;
revoke all on function public.team_holders(text, uuid) from public, anon, authenticated;
revoke all on function public.team_conflict(text, text, jsonb, uuid) from public, anon, authenticated;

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
  v_team text := public.team_clean_name(p_team_name);
  v_captain text := public.team_clean_name(p_captain_name);
  v_phone text := btrim(coalesce(p_captain_phone, ''));
  v_email text := nullif(btrim(coalesce(p_email, '')), '');
  v_digits integer := length(regexp_replace(v_phone, '\D', '', 'g'));
  v_settings public.team_signup_settings%rowtype;
  v_existing public.team_requests%rowtype;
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
  v_problem text;
  v_waitlist boolean;
begin
  if p_event_id !~ '^[a-z0-9]{6,16}$' then
    raise exception 'no such event';
  end if;
  if v_team = '' then
    raise exception 'enter your team''s name';
  end if;
  if length(v_team) > 60 then
    raise exception 'that team name is too long';
  end if;
  if public.team_name_hidden(v_team) then
    raise exception 'the team name has a character that can''t be shown';
  end if;
  if v_captain = '' then
    raise exception 'enter the captain''s name';
  end if;
  if length(v_captain) > 60 then
    raise exception 'the captain''s name is too long';
  end if;
  if public.team_name_hidden(v_captain) then
    raise exception 'the captain''s name has a character that can''t be shown';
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
  -- For share, as 0010's refuse_signup_when_cancelled reads it: a cancel being
  -- saved right now holds the row, so this waits for it and reads the
  -- cancelled copy. Taken after the settings row, the order delete_event takes.
  select state into v_state from public.tournaments where id = p_event_id for share;
  if jsonb_typeof(v_state -> 'cancelled') = 'object' then
    raise exception 'this event was cancelled';
  end if;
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
    v_name := case when jsonb_typeof(v_player -> 'name') = 'string' then public.team_clean_name(v_player ->> 'name') else '' end;
    if v_name = '' then
      raise exception 'player % needs a name', v_i;
    end if;
    if length(v_name) > 60 then
      raise exception 'player %''s name is too long', v_i;
    end if;
    if public.team_name_hidden(v_name) then
      raise exception 'player %''s name has a character that can''t be shown', v_i;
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

  -- One open request per phone. Whoever typed this phone may not be its owner,
  -- so the answer says only that it has already asked, never how that went. A
  -- declined request is not open: asking again replaces it and goes to the
  -- back of the line, as signing up again after withdrawing does in 0002.
  select * into v_existing from public.team_requests
   where event_id = p_event_id and phone_key = public.phone_key(v_phone) for update;
  if found and v_existing.status <> 'declined' then
    return jsonb_build_object('status', 'listed');
  end if;

  -- Limits against a flood of junk requests. Declined requests don't count
  -- toward the 200 open ones, so declining junk makes room for real teams; the
  -- 1000 on every row keeps the table bounded.
  if v_existing.id is null and (select count(*) from public.team_requests where event_id = p_event_id) >= 1000 then
    raise exception 'this event has reached its sign-up limit';
  end if;
  if (select count(*) from public.team_requests where event_id = p_event_id and status <> 'declined') >= 200 then
    raise exception 'this event has reached its sign-up limit';
  end if;

  -- A team the director could not add: its name is taken, or a player is
  -- already on another team or in another request.
  v_problem := public.team_conflict(p_event_id, v_team, v_players, v_existing.id);
  if v_problem is not null then
    raise exception '%', v_problem;
  end if;

  v_waitlist := public.team_spots_left(v_state) = 0;
  if v_existing.id is not null then
    update public.team_requests
       set team_name = v_team, captain_name = v_captain, captain_phone = v_phone, email = v_email,
           players = v_players, waitlist = v_waitlist, status = 'new', created_at = now(), status_at = now()
     where id = v_existing.id;
  else
    insert into public.team_requests (event_id, team_name, captain_name, captain_phone, phone_key, email, players, waitlist)
    values (p_event_id, v_team, v_captain, v_phone, public.phone_key(v_phone), v_email, v_players, v_waitlist);
  end if;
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

-- `waitlist` here is worked out now: a new request is on the waiting list when
-- the spots left are fewer than the new requests up to and including it,
-- oldest first.
create or replace function public.load_team_requests(p_id text, p_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_spots integer;
begin
  perform public.require_director(p_id, p_key);
  select public.team_spots_left(state) into v_spots from public.tournaments where id = p_id;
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
          'waitlist', r.status = 'new' and r.place > coalesce(v_spots, 0),
          'status', r.status,
          'at', (extract(epoch from r.created_at) * 1000)::bigint
        ) order by r.created_at, r.id)
        from (
          select q.*, row_number() over (partition by q.status = 'new' order by q.created_at, q.id) as place
            from public.team_requests q
           where q.event_id = p_id
        ) r
    ), '[]'::jsonb)
  );
end;
$$;

-- The changes the director's tab makes: add or decline a new request, and
-- restore a declined one. Restoring keeps its place in line and is checked
-- like a new request, since its name or players may have been taken since.
-- Asking for the status a request already has does nothing, so a second tap or
-- a second device is harmless.
create or replace function public.set_team_request_status(p_id text, p_key text, p_request_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request public.team_requests%rowtype;
  v_problem text;
  v_state jsonb;
begin
  perform public.require_director(p_id, p_key);
  if p_status is null or p_status not in ('new', 'added', 'declined') then
    raise exception 'bad status';
  end if;
  -- The same lock register_team takes, so a restore and a new request for the
  -- same name or player take turns.
  perform 1 from public.team_signup_settings where event_id = p_id for update;
  select * into v_request from public.team_requests where id = p_request_id and event_id = p_id for update;
  if not found then
    raise exception 'no such request';
  end if;
  if v_request.status = p_status then
    return;
  end if;
  if v_request.status = 'added' then
    raise exception 'this team is already on your team list. To take it off, withdraw it in the Teams tab';
  end if;
  if v_request.status = 'declined' and p_status = 'added' then
    raise exception 'restore this request before adding the team';
  end if;
  if p_status = 'new' then
    -- A restore puts a team back in line: refused once the event is cancelled,
    -- as 0010 refuses a withdrawn sign-up coming back. Declining still works.
    -- Locked first and checked after, as 0010 does.
    select state into v_state from public.tournaments where id = p_id for share;
    if jsonb_typeof(v_state -> 'cancelled') = 'object' then
      raise exception 'this event was cancelled';
    end if;
    v_problem := public.team_conflict(p_id, v_request.team_name, v_request.players, v_request.id);
    if v_problem is not null then
      raise exception '%', v_problem;
    end if;
  end if;
  update public.team_requests set status = p_status, status_at = now() where id = v_request.id;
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
