-- Runout v1: one row per tournament or event, state stored as a JSON document.
-- Anyone can read `tournaments.state` (the live view and public event page).
-- Writes go through save_tournament, which checks the director's secret key.
-- Private data (team contacts, payments, budget) lives in tournament_keys and
-- can only be read back through load_private with the same key.
-- Safe to run more than once.

create table if not exists public.tournaments (
  id text primary key,
  state jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.tournament_keys (
  id text primary key references public.tournaments (id) on delete cascade,
  key_hash text not null,
  private jsonb
);

alter table public.tournament_keys add column if not exists private jsonb;

alter table public.tournaments enable row level security;
alter table public.tournament_keys enable row level security;

drop policy if exists "tournaments are public to read" on public.tournaments;
create policy "tournaments are public to read"
  on public.tournaments for select using (true);
-- No policies on tournament_keys: it is only reachable from the functions below.

grant usage on schema public to anon, authenticated;
grant select on public.tournaments to anon, authenticated;
revoke all on public.tournament_keys from anon, authenticated;

-- Every stored event has a revision number that goes up by one on each save.
-- A save says which revision it was based on. If someone else saved in between,
-- it is refused, so one device can never silently overwrite another's work.
alter table public.tournaments add column if not exists rev integer not null default 0;

drop function if exists public.save_tournament(text, text, jsonb);
drop function if exists public.save_tournament(text, text, jsonb, jsonb);

create or replace function public.save_tournament(
  p_id text,
  p_key text,
  p_state jsonb,
  p_private jsonb default null,
  p_base_rev integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  h text := encode(sha256(convert_to(p_key, 'UTF8')), 'hex');
  existing text;
  current_rev integer;
begin
  -- A null makes a comparison null, not true, and an if on null does not
  -- raise. So nulls are refused by name before anything is compared (#156).
  if p_id is null or p_key is null or p_id !~ '^[a-z0-9]{6,16}$' or length(p_key) < 16 then
    raise exception 'bad id or key';
  end if;
  if p_state is null or p_state ->> 'id' is distinct from p_id
     or pg_column_size(p_state) > 400000
     or (p_private is not null and pg_column_size(p_private) > 400000) then
    raise exception 'bad state';
  end if;

  select key_hash into existing from public.tournament_keys where id = p_id;

  if existing is null then
    insert into public.tournaments (id, state, rev) values (p_id, p_state, 1);
    insert into public.tournament_keys (id, key_hash, private) values (p_id, h, p_private);
    return jsonb_build_object('status', 'saved', 'rev', 1);
  end if;
  if existing is distinct from h then
    raise exception 'wrong key';
  end if;

  -- Lock the row so two saves arriving together are judged one after the other.
  select rev into current_rev from public.tournaments where id = p_id for update;
  -- The key was there a moment ago, so the event was deleted while this save
  -- waited for the lock (0010). Say so, rather than "saved" with nothing saved.
  if not found then
    raise exception 'this event was deleted';
  end if;

  if p_base_rev is null then
    -- App versions from before revisions: the newer clock wins, as it did then.
    if coalesce((p_state ->> 'updatedAt')::numeric, 0)
       < coalesce((select (state ->> 'updatedAt')::numeric from public.tournaments where id = p_id), 0) then
      return jsonb_build_object('status', 'stale', 'rev', current_rev);
    end if;
  elsif p_base_rev <> current_rev then
    return jsonb_build_object('status', 'stale', 'rev', current_rev);
  end if;

  update public.tournaments set state = p_state, updated_at = now(), rev = current_rev + 1 where id = p_id;
  update public.tournament_keys set private = p_private where id = p_id;
  return jsonb_build_object('status', 'saved', 'rev', current_rev + 1);
end;
$$;

revoke all on function public.save_tournament(text, text, jsonb, jsonb, integer) from public;
grant execute on function public.save_tournament(text, text, jsonb, jsonb, integer) to anon, authenticated;

create or replace function public.load_private(p_id text, p_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  h text := encode(sha256(convert_to(p_key, 'UTF8')), 'hex');
  result jsonb;
begin
  select private into result from public.tournament_keys where id = p_id and key_hash = h;
  if not found then
    raise exception 'wrong key';
  end if;
  return result;
end;
$$;

revoke all on function public.load_private(text, text) from public;
grant execute on function public.load_private(text, text) to anon, authenticated;

-- The director's copy together with the revision it belongs to, read in one
-- step so the two always match. `state` is the public copy, for events saved
-- before private copies existed.
create or replace function public.load_event(p_id text, p_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  h text := encode(sha256(convert_to(p_key, 'UTF8')), 'hex');
  result jsonb;
begin
  select jsonb_build_object('private', k.private, 'state', t.state, 'rev', t.rev)
    into result
    from public.tournament_keys k
    join public.tournaments t on t.id = k.id
   where k.id = p_id and k.key_hash = h;
  if not found then
    raise exception 'wrong key';
  end if;
  return result;
end;
$$;

revoke all on function public.load_event(text, text) from public;
grant execute on function public.load_event(text, text) to anon, authenticated;

-- Live updates for the public view.
do $$
begin
  alter publication supabase_realtime add table public.tournaments;
exception when duplicate_object then null;
end $$;
