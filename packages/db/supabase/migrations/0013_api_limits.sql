-- Logic migration slice 3, part A (docs/decisions/0006-logic-in-repo.md,
-- "Slice 3A notes"): request limits for the server routes, counted here in our
-- own Postgres because serverless instances share no memory. The rules (which
-- counter, which limit, when to refuse) live in TypeScript
-- (packages/api/src/server/limits.ts and limit-numbers.ts); this table only
-- counts.
--
-- One row per counter and window: `bucket` names what is counted (for example
-- "save:<event id>", or "create-hour:<caller>", where the caller is a keyed
-- hash of the client's address, never the address itself), `window_start` and
-- `window_end` the fixed window it counts in, `count` how many so far. The
-- server deletes rows an hour after their window ends, a few at a time on
-- ordinary requests; no scheduled job and no extension.
--
-- This script only adds. It changes no existing row and takes nothing from
-- any role. It depends on 0012 (runout_server) and on none of 0007 to 0011.
-- Safe to run more than once.

create table if not exists public.api_limits (
  bucket text not null check (length(bucket) between 1 and 200),
  window_start timestamptz not null,
  window_end timestamptz not null,
  count integer not null default 1 check (count > 0),
  primary key (bucket, window_start),
  check (window_end > window_start)
);

-- The clean-up finds ended windows by their end.
create index if not exists api_limits_window_end on public.api_limits (window_end);

-- Deny by default: row security on, and no policy for anon or authenticated.
alter table public.api_limits enable row level security;

-- Supabase's default grants hand every new table in public to anon and
-- authenticated. Take them back by name: the counters are the server's alone.
revoke all on public.api_limits from public, anon, authenticated;

-- The server reads and adds counters, adds one to a count, and deletes ended
-- windows. It never changes a bucket name or a window. Revoking
-- first makes a re-run start from nothing (column grants included).
revoke all on public.api_limits from runout_server;
grant select, insert, delete on public.api_limits to runout_server;
grant update (count) on public.api_limits to runout_server;

drop policy if exists "server counts requests" on public.api_limits;
create policy "server counts requests" on public.api_limits
  for all to runout_server using (true) with check (true);
