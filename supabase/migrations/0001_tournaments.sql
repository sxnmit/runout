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

drop function if exists public.save_tournament(text, text, jsonb);

create or replace function public.save_tournament(p_id text, p_key text, p_state jsonb, p_private jsonb default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  h text := encode(sha256(convert_to(p_key, 'UTF8')), 'hex');
  existing text;
begin
  if p_id !~ '^[a-z0-9]{6,16}$' or length(p_key) < 16 then
    raise exception 'bad id or key';
  end if;
  if p_state ->> 'id' is distinct from p_id
     or pg_column_size(p_state) > 400000
     or (p_private is not null and pg_column_size(p_private) > 400000) then
    raise exception 'bad state';
  end if;

  select key_hash into existing from public.tournament_keys where id = p_id;

  if existing is null then
    insert into public.tournaments (id, state) values (p_id, p_state);
    insert into public.tournament_keys (id, key_hash, private) values (p_id, h, p_private);
  elsif existing = h then
    -- Newest state wins, so a delayed save from another device cannot roll things back.
    if coalesce((p_state ->> 'updatedAt')::numeric, 0)
       < coalesce((select (state ->> 'updatedAt')::numeric from public.tournaments where id = p_id), 0) then
      return;
    end if;
    update public.tournaments set state = p_state, updated_at = now() where id = p_id;
    update public.tournament_keys set private = p_private where id = p_id;
  else
    raise exception 'wrong key';
  end if;
end;
$$;

revoke all on function public.save_tournament(text, text, jsonb, jsonb) from public;
grant execute on function public.save_tournament(text, text, jsonb, jsonb) to anon, authenticated;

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

-- Live updates for the public view.
do $$
begin
  alter publication supabase_realtime add table public.tournaments;
exception when duplicate_object then null;
end $$;
