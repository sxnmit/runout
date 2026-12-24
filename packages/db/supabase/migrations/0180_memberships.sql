-- Memberships (migration block 0180-0199): a venue's membership plans and the
-- accounts that join them, paid through Stripe in test mode only. The rules are
-- in packages/domain/src/membership.ts; the routes in
-- packages/api/src/server/memberships.ts.
--
-- Tables (no access for anon or authenticated; the server's login runout_server
-- gets only what the memberships routes need):
--   membership_plans    a venue's plans: name, price in whole cents in the
--                       venue's currency, monthly or yearly, and the percent
--                       off event entries members get. A plan is never deleted
--                       while anyone joined it; closing it (active false) stops
--                       new joins and leaves running memberships to their end.
--                       Deleting a venue deletes its plans and their ended
--                       memberships, but is refused while a membership is
--                       still running (Stripe would keep charging).
--   memberships         a signed-in user's membership in a plan. Members are
--                       Supabase Auth users (the token's subject), so
--                       deleting the account deletes its memberships. price_cents is the price when they joined.
--                       stripe_subscription_id ties it to the test-mode
--                       subscription the webhook reports on.
--   membership_history  every change to a membership, with who made it: the
--                       trail behind its status. Ids only, never a name.
--   stripe_events       the id of every Stripe event applied, so an event Stripe
--                       sends twice is applied once.
--
-- Venue names, currencies and roles are read through public.server_venue_role
-- (0017) and the function below, so the server's login still gets nothing in
-- the venue schema. Depends on 0005, 0012, 0017 and 0100.
-- Adds only; changes no existing row. Safe to run more than once.

create table if not exists public.membership_plans (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references venue.venues (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  price_cents integer not null check (price_cents between 0 and 10000000),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  "interval" text not null check ("interval" in ('month', 'year')),
  event_discount_pct integer not null default 0 check (event_discount_pct between 0 and 100),
  active boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists membership_plans_by_venue on public.membership_plans (venue_id, active, price_cents);

create table if not exists public.memberships (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.membership_plans (id) on delete cascade,
  venue_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null check (status in ('pending', 'active', 'cancelling', 'past_due', 'cancelled')),
  price_cents integer not null check (price_cents between 0 and 10000000),
  started_at timestamptz,
  period_end timestamptz,
  cancel_at timestamptz,
  stripe_checkout_id text unique,
  stripe_subscription_id text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists memberships_by_user on public.memberships (user_id);
create index if not exists memberships_by_venue on public.memberships (venue_id, created_at desc);
create index if not exists memberships_by_plan on public.memberships (plan_id);

create table if not exists public.membership_history (
  id bigint generated always as identity primary key,
  membership_id uuid not null references public.memberships (id) on delete cascade,
  at timestamptz not null default now(),
  action text not null check (action in (
    'joined', 'activated', 'renewed', 'past_due', 'cancel_requested', 'resumed', 'ended'
  )),
  -- The account that made the change; null when Stripe's webhook did.
  by_user uuid,
  status text not null
);
create index if not exists membership_history_by_membership on public.membership_history (membership_id, at);

create table if not exists public.stripe_events (
  id text primary key check (char_length(id) between 1 and 255),
  type text not null,
  received_at timestamptz not null default now()
);

alter table public.membership_plans enable row level security;
alter table public.memberships enable row level security;
alter table public.membership_history enable row level security;
alter table public.stripe_events enable row level security;
revoke all on public.membership_plans, public.memberships, public.membership_history, public.stripe_events from public, anon, authenticated;
revoke all on public.membership_plans, public.memberships, public.membership_history, public.stripe_events from runout_server;
grant select, insert on public.membership_plans to runout_server;
grant update (name, price_cents, event_discount_pct, active, updated_at) on public.membership_plans to runout_server;
grant select, insert, delete on public.memberships to runout_server;
grant update (status, started_at, period_end, cancel_at, stripe_checkout_id, stripe_subscription_id, updated_at) on public.memberships to runout_server;
grant select, insert on public.membership_history to runout_server;
grant select, insert on public.stripe_events to runout_server;

drop policy if exists "server runs memberships" on public.membership_plans;
create policy "server runs memberships" on public.membership_plans for all to runout_server using (true) with check (true);
drop policy if exists "server runs memberships" on public.memberships;
create policy "server runs memberships" on public.memberships for all to runout_server using (true) with check (true);
drop policy if exists "server runs memberships" on public.membership_history;
create policy "server runs memberships" on public.membership_history for all to runout_server using (true) with check (true);
drop policy if exists "server runs memberships" on public.stripe_events;
create policy "server runs memberships" on public.stripe_events for all to runout_server using (true) with check (true);

-- A plan (and so its venue) can't be deleted while one of its memberships still
-- runs: cancel them first, so nobody is charged for a venue that is gone.
create or replace function public.membership_plans_keep_running()
returns trigger
language plpgsql
set search_path = ''
as $fn$
begin
  if exists (select 1 from public.memberships m where m.plan_id = old.id and m.status in ('active', 'cancelling', 'past_due')) then
    raise exception 'membership plan % still has running memberships', old.id using errcode = '23503';
  end if;
  return old;
end;
$fn$;
drop trigger if exists membership_plans_keep_running on public.membership_plans;
create trigger membership_plans_keep_running before delete on public.membership_plans
  for each row execute function public.membership_plans_keep_running();
revoke all on function public.membership_plans_keep_running() from public, anon, authenticated;

-- Display names of these accounts, for a venue's member list (no email or
-- phone: accounts keep none). p_users is a JSON array of user ids.
create or replace function public.server_memberships_names(p_users jsonb)
returns table (user_id uuid, name text)
language sql
stable
security definer
set search_path = ''
as $fn$
  select a.user_id, a.display_name from public.accounts a
   where a.user_id in (select (e.value #>> '{}')::uuid from jsonb_array_elements(p_users) e)
$fn$;

revoke all on function public.server_memberships_names(jsonb) from public, anon, authenticated;
grant execute on function public.server_memberships_names(jsonb) to runout_server;

-- A venue's name and currency, for plan prices and the player's list. Venue
-- names are public. No row: no such venue.
create or replace function public.server_memberships_venue(p_venue uuid)
returns table (name text, currency text)
language sql
stable
security definer
set search_path = ''
as $fn$
  select v.name, v.currency from venue.venues v where v.id = p_venue
$fn$;

revoke all on function public.server_memberships_venue(uuid) from public, anon, authenticated;
grant execute on function public.server_memberships_venue(uuid) to runout_server;
do $grants$
begin
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.server_memberships_venue(uuid) from service_role';
    execute 'revoke all on function public.server_memberships_names(jsonb) from service_role';
  end if;
end $grants$;
