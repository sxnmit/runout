-- Phone app push notifications (PH8 "Get called to my table"): the phone's
-- push token for a sign-up, and a record of which notifications went out, so
-- each one goes out once. First file of the 0200 block (the phone app).
--
-- NOT APPLIED TO STAGING until Sunny signs off F-3 (what is kept and for how
-- long, and the privacy notice wording). Do not merge it into dev before
-- that: the staging job applies every new migration on a push to dev.
--
-- What is stored:
--   push_tokens  one row per sign-up that asked for notifications: the sign-up
--                (registrations.id), its event, the Expo push token its phone
--                gave, when it was saved and when it was last used. A push
--                token only lets Expo deliver to that app on that phone; it is
--                still treated as personal data (it points at one device).
--   push_sent    one row per notification already claimed: the event and a
--                key ("table:<match id>:<table>" or "promoted:<registration
--                id>"). Ids only, no names, no contact details.
--
-- The sign-up's private code is never stored here. The phone proves it holds
-- the sign-up by sending the code; server_push_token_put looks it up by its
-- sha256 in signup_codes (0011, 0018), as cancel_signup does, and keeps only
-- the token against the sign-up.
--
-- How long a token is kept, whichever comes first:
--   - the sign-up is withdrawn (the player cancels by code, or the director
--     removes them): the push_token_drop trigger below deletes it at once;
--   - the event or the sign-up is deleted: on delete cascade, at once;
--   - the event ends or is cancelled: the server calls
--     server_push_forget_event after such a save through the server path
--     with push on; any other way (the old save path, push off at the time),
--     the daily purge deletes it within a day;
--   - Expo says the phone no longer has the app (DeviceNotRegistered):
--     server_push_forget_tokens;
--   - 30 days after it was saved: the daily purge (push_purge) deletes it,
--     with every push_sent row older than that.
-- No token is saved for an event that is over: server_push_token_put answers
-- false once the event's copy is done or cancelled, or the sign-up is
-- withdrawn, so nothing lands after server_push_forget_event ran.
--
-- What is guaranteed, and what needs pg_cron: the daily purge is a pg_cron
-- job (runout-push-purge, 04:23 UTC), scheduled here when the project has
-- pg_cron (Supabase: Database > Extensions), as 0101 schedules the audit
-- purge. Without pg_cron (a plain Postgres, PGlite in tests) nothing is
-- scheduled, and the 30 day and event-end deletes then happen only a little
-- at a time: every token put and every claim also runs push_purge for up to
-- 100 rows. So on staging and prod, pg_cron must be on before push is turned
-- on (RUNOUT_PUSH), or tokens can outlive 30 days in a quiet stretch. A
-- re-run of this file after pg_cron is turned on schedules the job.
--
-- Who may do what: nobody reads or writes these tables directly. Row level
-- security is on with no policy, and anon, authenticated, service_role and
-- runout_server hold nothing on them. runout_server runs the five
-- server_push_* functions and nothing else here (push_purge and the trigger's
-- function are run by nobody directly; pg_cron runs the purge as the owner);
-- each is security definer,
-- owned by whoever runs this file, with search_path set to '' and every name
-- written out in full, as 0017 and 0018 do. Supabase's default grants hand new
-- tables and functions in public to anon, authenticated and service_role, so
-- each is taken back by name.
--
-- Lock order, the same as a save's and cancel_signup's: the event's row
-- (tournaments), then the sign-up's row (registrations). server_push_token_put
-- takes the event row for key share first, so it never holds a sign-up row
-- while waiting on a save that will update that sign-up. It then locks the
-- sign-up row for share, so a cancel or a director's Remove of that sign-up
-- either waits for the token to be saved (and its trigger then deletes it) or
-- goes first (and the put then finds no live sign-up and answers false).
--
-- Everything is in one DO block, so it applies all at once or not at all. Not
-- a top-level begin/commit: the staging apply job runs each file in its own
-- transaction with its history row. Adding the trigger takes a brief lock on
-- registrations that blocks writes to it (not reads) for the moment it takes.
-- Depends on 0001, 0002, 0011 and 0012. Safe to run more than once (the
-- cron job is replaced by name).

do $migration$
begin
  -- -------------------------------------------------------------------------
  -- Tables
  -- -------------------------------------------------------------------------

  create table if not exists public.push_tokens (
    registration_id uuid primary key references public.registrations (id) on delete cascade,
    event_id text not null references public.tournaments (id) on delete cascade,
    token text not null check (char_length(token) <= 200),
    created_at timestamptz not null default now(),
    last_used_at timestamptz
  );
  create index if not exists push_tokens_by_event on public.push_tokens (event_id);
  create index if not exists push_tokens_by_token on public.push_tokens (token);
  create index if not exists push_tokens_by_age on public.push_tokens (created_at);

  create table if not exists public.push_sent (
    event_id text not null references public.tournaments (id) on delete cascade,
    dedupe_key text not null check (char_length(dedupe_key) <= 120),
    created_at timestamptz not null default now(),
    primary key (event_id, dedupe_key)
  );
  create index if not exists push_sent_by_age on public.push_sent (created_at);

  alter table public.push_tokens enable row level security;
  alter table public.push_sent enable row level security;
  -- No policies: reached through the functions below only.
  revoke all on public.push_tokens, public.push_sent from public, anon, authenticated, runout_server;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on public.push_tokens, public.push_sent from service_role';
  end if;

  -- -------------------------------------------------------------------------
  -- The purge: what may not be kept any longer
  -- -------------------------------------------------------------------------

  -- Deletes tokens saved more than 30 days ago, tokens of an event whose copy
  -- is done or cancelled (as eventOver in push-triggers.ts reads it), and
  -- push_sent rows older than 30 days. p_limit caps each of the two deletes
  -- (null: everything, as the daily job runs it). A row someone else holds
  -- is skipped, not waited for (the next run takes it), so the purge inside
  -- a put or a claim never waits on a save or a cancel. How many rows went.
  create or replace function public.push_purge(p_limit integer default null)
  returns integer
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  declare
    v_tokens integer;
    v_sent integer;
  begin
    delete from public.push_tokens t
     where t.registration_id in (
       select o.registration_id
         from public.push_tokens o
         join public.tournaments tr on tr.id = o.event_id
        where o.created_at < pg_catalog.now() - interval '30 days'
           or (tr.state ->> 'status') = 'done'
           or coalesce(tr.state -> 'cancelled', 'null'::jsonb) not in ('null'::jsonb, 'false'::jsonb)
        limit p_limit
          for update of o skip locked);
    get diagnostics v_tokens = row_count;
    delete from public.push_sent s
     where (s.event_id, s.dedupe_key) in (
       select o.event_id, o.dedupe_key from public.push_sent o
        where o.created_at < pg_catalog.now() - interval '30 days'
        limit p_limit
          for update skip locked);
    get diagnostics v_sent = row_count;
    return v_tokens + v_sent;
  end;
  $fn$;

  -- -------------------------------------------------------------------------
  -- Saving and forgetting a sign-up's token
  -- -------------------------------------------------------------------------

  -- Saves p_token for the live sign-up (confirmed or waitlisted, a sign-up
  -- rather than a player the director typed in) of p_event_id whose private
  -- code is p_code, in place of any token it had. False when the code matches
  -- no live sign-up of this event, or the event's copy is done or cancelled
  -- (its tokens are already forgotten, so none may land after). Also runs the
  -- purge for up to 100 rows. A token that isn't an Expo push token is
  -- refused (22023): the route checks it first, so that is a bug guard.
  create or replace function public.server_push_token_put(p_event_id text, p_code text, p_token text)
  returns boolean
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  declare
    v_hash text;
    v_registration uuid;
    v_state jsonb;
  begin
    if p_token is null or p_token !~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,100}\]$' then
      raise exception 'not a push token' using errcode = 'invalid_parameter_value';
    end if;
    if p_code is null or p_code !~ '^[0-9a-f]{32}$' or p_event_id is null then
      return false;
    end if;
    v_hash := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_code, 'UTF8')), 'hex');
    perform public.push_purge(100);
    -- The event row first (see the lock order in the header). Read after the
    -- lock: a save marking it done that went first is seen here, and one that
    -- comes after waits for this put, then its forget deletes the token.
    select t.state into v_state from public.tournaments t where t.id = p_event_id for key share;
    if not found then
      return false;
    end if;
    if (v_state ->> 'status') = 'done'
       or coalesce(v_state -> 'cancelled', 'null'::jsonb) not in ('null'::jsonb, 'false'::jsonb) then
      return false;
    end if;
    select r.id into v_registration
      from public.signup_codes c
      join public.registrations r on r.id = c.registration_id
     where c.code_hash = v_hash
       and r.event_id = p_event_id
       and r.source = 'signup'
       and r.status in ('confirmed', 'waitlisted')
       for share of r;
    if v_registration is null then
      return false;
    end if;
    -- Once the lock is held, the code is checked again in a statement of its
    -- own: a join that waited on the lock keeps the code row from before the
    -- wait, and a sign-up again in that time has a new code.
    if not exists (
      select 1 from public.signup_codes c
       where c.registration_id = v_registration and c.code_hash = v_hash
    ) then
      return false;
    end if;
    insert into public.push_tokens (registration_id, event_id, token)
    values (v_registration, p_event_id, p_token)
    on conflict (registration_id) do update
      set token = excluded.token, event_id = excluded.event_id, created_at = pg_catalog.now(), last_used_at = null;
    return true;
  end;
  $fn$;

  -- Deletes the token of the sign-up of p_event_id whose code is p_code, in
  -- any status. False when there was none, or no such sign-up.
  create or replace function public.server_push_token_delete(p_event_id text, p_code text)
  returns boolean
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  begin
    if p_code is null or p_code !~ '^[0-9a-f]{32}$' or p_event_id is null then
      return false;
    end if;
    delete from public.push_tokens t
     using public.signup_codes c, public.registrations r
     where c.code_hash = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_code, 'UTF8')), 'hex')
       and r.id = c.registration_id
       and r.event_id = p_event_id
       and r.source = 'signup'
       and t.registration_id = r.id;
    return found;
  end;
  $fn$;

  -- -------------------------------------------------------------------------
  -- Claiming a notification, once
  -- -------------------------------------------------------------------------

  -- p_claims is a JSON list of {"key": text, "registrationIds": [uuid text]}
  -- (at most 200 claims of at most 200 sign-ups each). Each key is recorded
  -- for the event once; the answer holds the phones to send to for the keys
  -- this call recorded only, so two saves at once, or the same save again,
  -- send each notification once. A sign-up with no token is simply not in the
  -- answer. Ids that aren't uuids are skipped. Also runs the purge for up to
  -- 100 rows.
  create or replace function public.server_push_claim(p_event_id text, p_claims jsonb)
  returns table (dedupe_key text, registration_id uuid, token text, event_name text)
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  #variable_conflict use_column
  declare
    v_new text[];
    v_keys text[];
    v_registrations uuid[];
    v_name text;
  begin
    if p_event_id is null or p_claims is null or pg_catalog.jsonb_typeof(p_claims) <> 'array' or pg_catalog.jsonb_array_length(p_claims) > 200 then
      raise exception 'claims must be a list of at most 200' using errcode = 'invalid_parameter_value';
    end if;

    perform public.push_purge(100);

    select coalesce(tr.state ->> 'name', '') into v_name from public.tournaments tr where tr.id = p_event_id;
    if not found then
      return;
    end if;

    with wanted as (
      select distinct c ->> 'key' as k
        from pg_catalog.jsonb_array_elements(p_claims) c
       where pg_catalog.jsonb_typeof(c) = 'object' and c ->> 'key' is not null
    ), ins as (
      insert into public.push_sent (event_id, dedupe_key)
      select p_event_id, w.k from wanted w
      on conflict (event_id, dedupe_key) do nothing
      returning dedupe_key
    )
    select coalesce(pg_catalog.array_agg(ins.dedupe_key), '{}') into v_new from ins;

    if pg_catalog.cardinality(v_new) = 0 then
      return;
    end if;

    -- The sign-ups each newly recorded key is for, as two lists side by side.
    select coalesce(pg_catalog.array_agg(x.k order by x.k, x.r), '{}'), coalesce(pg_catalog.array_agg(x.r order by x.k, x.r), '{}')
      into v_keys, v_registrations
      from (
        select distinct c ->> 'key' as k, rid::uuid as r
          from pg_catalog.jsonb_array_elements(p_claims) c
          cross join lateral pg_catalog.jsonb_array_elements_text(
            case when pg_catalog.jsonb_typeof(c -> 'registrationIds') = 'array'
                  and pg_catalog.jsonb_array_length(c -> 'registrationIds') <= 200
                 then c -> 'registrationIds' else '[]'::jsonb end) rid
         where pg_catalog.jsonb_typeof(c) = 'object'
           and c ->> 'key' = any (v_new)
           and rid ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      ) x;

    update public.push_tokens t set last_used_at = pg_catalog.now()
     where t.event_id = p_event_id and t.registration_id = any (v_registrations);

    return query
      select x.k, t.registration_id, t.token, v_name
        from rows from (pg_catalog.unnest(v_keys), pg_catalog.unnest(v_registrations)) as x(k, r)
        join public.push_tokens t on t.registration_id = x.r and t.event_id = p_event_id
       order by x.k, t.registration_id;
  end;
  $fn$;

  -- -------------------------------------------------------------------------
  -- Forgetting tokens
  -- -------------------------------------------------------------------------

  -- Every token of the event (it ended or was cancelled). How many went.
  create or replace function public.server_push_forget_event(p_event_id text)
  returns integer
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  declare
    v_count integer;
  begin
    delete from public.push_tokens t where t.event_id = p_event_id;
    get diagnostics v_count = row_count;
    return v_count;
  end;
  $fn$;

  -- These tokens, wherever they are (Expo said the phone no longer has the
  -- app). At most 100 per call. How many went.
  create or replace function public.server_push_forget_tokens(p_tokens text[])
  returns integer
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  declare
    v_count integer;
  begin
    if p_tokens is null then
      return 0;
    end if;
    if pg_catalog.cardinality(p_tokens) > 100 then
      raise exception 'at most 100 tokens at a time' using errcode = 'invalid_parameter_value';
    end if;
    delete from public.push_tokens t where t.token = any (p_tokens);
    get diagnostics v_count = row_count;
    return v_count;
  end;
  $fn$;

  -- -------------------------------------------------------------------------
  -- A withdrawn sign-up loses its token
  -- -------------------------------------------------------------------------

  -- Whoever withdraws it: the player by code (cancel_signup, which runs in
  -- Supabase, not in our server), the director's Remove, or a save. Security
  -- definer, because none of those callers has a grant on push_tokens.
  create or replace function public.push_token_drop()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
  as $fn$
  begin
    delete from public.push_tokens t where t.registration_id = new.id;
    return null;
  end;
  $fn$;

  drop trigger if exists push_token_drop on public.registrations;
  create trigger push_token_drop
    after update of status on public.registrations
    for each row
    when (new.status = 'withdrawn')
    execute function public.push_token_drop();

  -- -------------------------------------------------------------------------
  -- Who may run what: runout_server the five server_push_* functions, nobody
  -- the purge or the trigger's function.
  -- -------------------------------------------------------------------------

  revoke all on function public.server_push_token_put(text, text, text) from public, anon, authenticated, runout_server;
  revoke all on function public.server_push_token_delete(text, text) from public, anon, authenticated, runout_server;
  revoke all on function public.server_push_claim(text, jsonb) from public, anon, authenticated, runout_server;
  revoke all on function public.server_push_forget_event(text) from public, anon, authenticated, runout_server;
  revoke all on function public.server_push_forget_tokens(text[]) from public, anon, authenticated, runout_server;
  revoke all on function public.push_token_drop() from public, anon, authenticated, runout_server;
  revoke all on function public.push_purge(integer) from public, anon, authenticated, runout_server;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.server_push_token_put(text, text, text), public.server_push_token_delete(text, text),'
         || ' public.server_push_claim(text, jsonb), public.server_push_forget_event(text),'
         || ' public.server_push_forget_tokens(text[]), public.push_token_drop(), public.push_purge(integer) from service_role';
  end if;
  grant execute on function public.server_push_token_put(text, text, text) to runout_server;
  grant execute on function public.server_push_token_delete(text, text) to runout_server;
  grant execute on function public.server_push_claim(text, jsonb) to runout_server;
  grant execute on function public.server_push_forget_event(text) to runout_server;
  grant execute on function public.server_push_forget_tokens(text[]) to runout_server;

  -- -------------------------------------------------------------------------
  -- The daily purge (see "What is guaranteed" in the header)
  -- -------------------------------------------------------------------------

  if pg_catalog.to_regprocedure('cron.schedule(text,text,text)') is not null then
    execute $sql$select cron.schedule('runout-push-purge', '23 4 * * *', $job$select public.push_purge()$job$)$sql$;
  else
    raise notice 'pg_cron is not installed: the daily push token purge is not scheduled (tokens then go only a little at a time, on puts and claims).';
  end if;
end
$migration$;
