-- Runout v1: one row per tournament, state stored as a JSON document.
-- Anyone can read (the live view). Writes go through save_tournament, which
-- checks the director's secret key. The key itself never leaves key storage.

create table if not exists public.tournaments (
  id text primary key,
  state jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.tournament_keys (
  id text primary key references public.tournaments (id) on delete cascade,
  key_hash text not null
);

alter table public.tournaments enable row level security;
alter table public.tournament_keys enable row level security;

drop policy if exists "tournaments are public to read" on public.tournaments;
create policy "tournaments are public to read"
  on public.tournaments for select using (true);
-- No policies on tournament_keys: it is only reachable from the function below.

create or replace function public.save_tournament(p_id text, p_key text, p_state jsonb)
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
  if p_state ->> 'id' is distinct from p_id or pg_column_size(p_state) > 400000 then
    raise exception 'bad state';
  end if;

  select key_hash into existing from public.tournament_keys where id = p_id;

  if existing is null then
    insert into public.tournaments (id, state) values (p_id, p_state);
    insert into public.tournament_keys (id, key_hash) values (p_id, h);
  elsif existing = h then
    update public.tournaments set state = p_state, updated_at = now() where id = p_id;
  else
    raise exception 'wrong key';
  end if;
end;
$$;

revoke all on function public.save_tournament(text, text, jsonb) from public;
grant execute on function public.save_tournament(text, text, jsonb) to anon, authenticated;

-- Live updates for the public view.
do $$
begin
  alter publication supabase_realtime add table public.tournaments;
exception when duplicate_object then null;
end $$;
