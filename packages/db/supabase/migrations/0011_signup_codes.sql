-- Runout v11: a player cancels their own sign-up. Run 0001 to 0010 first, then
-- this. Whenever any of them changes, run all of them again in number order.
-- Safe to run more than once.
--
-- There are no player accounts, and anyone can type anyone's phone, so a phone
-- proves nothing. Instead each sign-up gets a private code when it is made.
-- The code goes back to the device that signed up, which keeps it and shows it
-- as a private link (/join/<id>#c=<code>). Whoever holds the code can see and
-- cancel that one sign-up, and nothing else. Only the code's sha256 is stored,
-- as tournament_keys stores the director key, so a copy of this table cancels
-- nobody.
--
-- What this adds:
--   signup_codes            one row per sign-up that has a code: the hash only.
--   registrations.withdrawn_by, withdrawn_at
--                           who took a sign-up off the list ('player' or
--                           'director') and when. Kept up to date by a
--                           trigger, so 0002's functions need no change.
--   forget_old_signup_code  a trigger: signing up again after a cancel or a
--                           removal drops the old code, on every path.
--   sign_up(...)            register_player (0002), plus a fresh code for a
--                           new place on the list. register_player stays as it
--                           is for older app versions; their sign-ups get no code.
--   my_signup(id, code)     the code holder's own sign-up: name and status.
--   cancel_signup(id, code) withdraws that sign-up and moves the waiting list
--                           up, as a director's Remove does (a cancelled event
--                           too). Refused once the tournament has started.
--   load_registrations      as in 0002, plus cancelledAt for a sign-up the
--                           player cancelled themselves.
-- Nothing here changes or deletes existing data. Sign-ups made before this
-- script have no code; the director can still remove them.

-- ---------------------------------------------------------------------------
-- First, the lock
-- ---------------------------------------------------------------------------

-- Sign-ups keep coming in while this runs. Without this line, the new table's
-- reference to registrations takes a weaker lock on it first, and the
-- "alter table registrations" lines below then wait on any sign-up in flight
-- while that sign-up waits on us: Postgres calls it a deadlock and drops one
-- of the two (seen in 4 of 6 runs, Dec 17). Taking the strongest lock before
-- anything else means a sign-up in flight finishes first and the next one
-- waits until this script is done. It is held to the end of the transaction
-- the staging job runs this file in. A DO block, because a bare LOCK is
-- refused outside a transaction: run without one (autocommit), it holds the
-- lock only for this statement, and nothing else changes. signup_codes is
-- locked too when it is already there (this script run again), so codes are
-- not read halfway through either.
do $lock$
begin
  lock table public.registrations in access exclusive mode;
  if pg_catalog.to_regclass('public.signup_codes') is not null then
    lock table public.signup_codes in access exclusive mode;
  end if;
end
$lock$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.signup_codes (
  registration_id uuid primary key references public.registrations (id) on delete cascade,
  code_hash text not null unique,
  created_at timestamptz not null default now()
);

alter table public.signup_codes enable row level security;
-- No policies: read through the functions below only.
revoke all on public.signup_codes from anon, authenticated;

alter table public.registrations add column if not exists withdrawn_by text;
alter table public.registrations add column if not exists withdrawn_at timestamptz;
alter table public.registrations drop constraint if exists registrations_withdrawn_by;
alter table public.registrations add constraint registrations_withdrawn_by check (withdrawn_by in ('player', 'director'));

-- ---------------------------------------------------------------------------
-- Who withdrew a sign-up, and when
-- ---------------------------------------------------------------------------

-- Every change of status goes through here, from any function: a sign-up taken
-- off the list is stamped with the time, and with 'director' unless the update
-- itself said 'player' (only cancel_signup does). A sign-up back on the list,
-- by a new sign-up or the director, loses both, so an old cancel never shows
-- against a later spot.
create or replace function public.stamp_withdrawal()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.status <> 'withdrawn' then
    new.withdrawn_by := null;
    new.withdrawn_at := null;
  elsif old.status is distinct from 'withdrawn' then
    new.withdrawn_by := coalesce(new.withdrawn_by, 'director');
    new.withdrawn_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists stamp_withdrawal on public.registrations;
create trigger stamp_withdrawal
  before update of status on public.registrations
  for each row execute function public.stamp_withdrawal();

revoke all on function public.stamp_withdrawal() from public, anon, authenticated;

-- A withdrawn sign-up that comes back as a new place in line (signed up again,
-- so its time in line moved) loses its old code, whoever signed it up again:
-- sign_up below then gives it a new one, and so does the server's sign-up
-- route (logic migration slice 3B, through 0018's server_signup_code). So an
-- old link never opens a later spot. A director's Restore keeps the
-- sign-up's place and its code. Security definer, because the server's role
-- has no grant on signup_codes.
create or replace function public.forget_old_signup_code()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.signup_codes where registration_id = new.id;
  return null;
end;
$$;

drop trigger if exists forget_old_signup_code on public.registrations;
create trigger forget_old_signup_code
  after update of status on public.registrations
  for each row
  when (old.status = 'withdrawn' and new.status <> 'withdrawn' and new.created_at is distinct from old.created_at)
  execute function public.forget_old_signup_code();

revoke all on function public.forget_old_signup_code() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Helpers, for the functions below only
-- ---------------------------------------------------------------------------

-- The sign-up a code belongs to, in this event, or null. A code is 32 hex
-- characters; anything else matches nothing without a lookup.
create or replace function public.signup_by_code(p_event_id text, p_code text)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select c.registration_id
    from public.signup_codes c
    join public.registrations r on r.id = c.registration_id
   where p_code ~ '^[0-9a-f]{32}$'
     and c.code_hash = encode(sha256(convert_to(p_code, 'UTF8')), 'hex')
     and r.event_id = p_event_id
     and r.source = 'signup'
$$;

revoke all on function public.signup_by_code(text, text) from public, anon, authenticated;

-- Supabase's default grants also hand new functions in public to service_role,
-- so the three helpers above are taken back from it by name too (only where
-- that role exists: a plain Postgres has none).
do $revoke$
begin
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.stamp_withdrawal(), public.forget_old_signup_code(),'
         || ' public.signup_by_code(text, text) from service_role';
  end if;
end
$revoke$;

-- ---------------------------------------------------------------------------
-- Signing up, with a code
-- ---------------------------------------------------------------------------

-- The same checks and answers as register_player, which does the work. When it
-- gives a new place on the list (a first sign-up, or coming back after a
-- cancel or removal), the sign-up gets a new code and any older code for it
-- stops working. A phone already on the list gets no code: whoever typed it
-- may not be its owner.
create or replace function public.sign_up(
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
  v_reply jsonb;
  v_registration uuid;
  v_code text;
begin
  v_reply := public.register_player(p_event_id, p_name, p_phone, p_email, p_fargo_rating, p_skill, p_fargo_id);
  if v_reply ->> 'status' not in ('confirmed', 'waitlisted') then
    return v_reply;
  end if;
  -- register_player found or made this phone's sign-up in this transaction and
  -- still holds the event's settings row, so nothing else changed it since.
  select r.id into v_registration
    from public.registrations r
    join public.players p on p.id = r.player_id
   where r.event_id = p_event_id and r.source = 'signup' and p.phone_key = public.phone_key(p_phone);
  v_code := replace(gen_random_uuid()::text, '-', '');
  insert into public.signup_codes (registration_id, code_hash)
  values (v_registration, encode(sha256(convert_to(v_code, 'UTF8')), 'hex'))
  on conflict (registration_id) do update set code_hash = excluded.code_hash, created_at = now();
  return v_reply || jsonb_build_object('code', v_code);
end;
$$;

-- ---------------------------------------------------------------------------
-- The code holder's side
-- ---------------------------------------------------------------------------

-- Null for a wrong code, the same as for an event that does not exist, so a
-- guess learns nothing.
create or replace function public.my_signup(p_event_id text, p_code text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'name', r.name,
    'status', r.status,
    'withdrawnBy', r.withdrawn_by
  )
  from public.registrations r
  where r.id = public.signup_by_code(p_event_id, p_code)
$$;

-- Withdrawing twice, or after the director removed them, changes nothing and
-- answers the same, so a second tap or a second phone is harmless.
create or replace function public.cancel_signup(p_event_id text, p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_registration uuid;
  v_state jsonb;
begin
  -- A code that cannot be one is refused before waiting on anything.
  if p_code is null or p_code !~ '^[0-9a-f]{32}$' then
    raise exception 'this sign-up link does not work. Ask the host';
  end if;
  -- A code that matches no sign-up now is refused before the lock too, so a
  -- flood of wrong codes never queues behind, or holds up, the event's
  -- sign-ups. This read takes no lock and decides nothing: a code that
  -- matches here is looked up again under the lock below.
  if public.signup_by_code(p_event_id, p_code) is null then
    raise exception 'this sign-up link does not work. Ask the host';
  end if;
  -- The same lock register_player and set_registration_status take, so a
  -- cancel and a sign-up for the freed spot take turns. The code is looked up
  -- again once the lock is held: a sign-up again in flight replaces it, and
  -- an old link checked before that would withdraw the new spot.
  perform 1 from public.signup_settings where event_id = p_event_id for update;
  v_registration := public.signup_by_code(p_event_id, p_code);
  if v_registration is null then
    raise exception 'this sign-up link does not work. Ask the host';
  end if;
  -- The published copy, taken after the settings row as delete_event (0010)
  -- does. For share: a start or a cancel being saved right now is waited for
  -- and then read, rather than the copy before it.
  select state into v_state from public.tournaments where id = p_event_id for share;
  if v_state ->> 'status' is distinct from 'setup' then
    raise exception 'the tournament has started. Ask the host';
  end if;
  update public.registrations set status = 'withdrawn', withdrawn_by = 'player'
   where id = v_registration and status <> 'withdrawn';
  -- The next person waiting moves up, as a director's Remove does, even on a
  -- cancelled event (#82): reopening it promotes nobody, so a spot left empty
  -- here would go to whoever signs up next, ahead of the waiting list. While
  -- the event is cancelled the join page shows the cancelled notice, not
  -- "You're in".
  if found then
    perform public.promote_waitlist(p_event_id);
  end if;
  return public.my_signup(p_event_id, p_code);
end;
$$;

-- ---------------------------------------------------------------------------
-- The director's list, as in 0002, with who cancelled and when
-- ---------------------------------------------------------------------------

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
          'at', (extract(epoch from e.created_at) * 1000)::bigint,
          'cancelledAt', case when e.status = 'withdrawn' and e.withdrawn_by = 'player'
                              then (extract(epoch from e.withdrawn_at) * 1000)::bigint end
        ) order by e.created_at, e.id)
        from public.registrations e
       where e.event_id = p_id and e.source = 'signup'
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.sign_up(text, text, text, text, integer, integer, text) from public;
revoke all on function public.my_signup(text, text) from public;
revoke all on function public.cancel_signup(text, text) from public;
revoke all on function public.load_registrations(text, text) from public;
grant execute on function public.sign_up(text, text, text, text, integer, integer, text) to anon, authenticated;
grant execute on function public.my_signup(text, text) to anon, authenticated;
grant execute on function public.cancel_signup(text, text) to anon, authenticated;
grant execute on function public.load_registrations(text, text) to anon, authenticated;
