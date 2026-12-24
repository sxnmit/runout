-- POS4 (journey 10, /tmp/team/pos-slices.md; issues #56 and #57 on the server
-- path): the ledger and the cash checkout, through our own server routes
-- (packages/api/src/server/venue-pos-handle.ts). The contract, with every
-- rule, is packages/api/src/venue-pos-contract.ts; the rules themselves are
-- TypeScript (packages/domain/src/venue-pos.ts), and the tables, triggers and
-- functions here are the database's backstop, worded the same way.
--
-- Three new tables, all server path only (as 0017, Sunny's box 8: runout_server
-- still has nothing in the venue schema, not even usage; anon and
-- authenticated get nothing either). Row level security on, no policy.
--   venue.payments          one payment for a tab: cash or card, its status,
--                           the amount in whole cents in the venue's currency,
--                           the venue's tax rate when it was taken, the
--                           screen's key (unique per venue), the cash handed
--                           over and the change (cash only), who took it and
--                           when. At most one pending or succeeded payment per
--                           tab. A payment that went through can't change or
--                           be deleted (PAYMENT_LOCKED); only who took it may
--                           be cleared, when that user is deleted.
--   venue.ledger_entries    what a payment was for, one row per kind with an
--                           amount (table_time, item, tax, tip, rounding),
--                           adding up to the payment, each with the business
--                           day it landed on (stored, never worked out again).
--                           Append only, for everyone, the table's owner
--                           included (LEDGER_APPEND_ONLY): a correction is a
--                           new row. A rounding row is cash only, -2 to +2.
--   venue.empty_tab_closes  the log of $0 tabs closed with no payment: which
--                           tab, who, when (the tab's close) and the key.
--
-- Cash rounding (decisions.md, Dec 24, and Q8): a cash total in CAD is
-- rounded once, on the final total with the tip in it, to the nearest 5
-- cents; other currencies (USD still has the penny) and card stay exact.
--
-- Everything goes through the functions below, in public: security definer,
-- search_path '', every name written out in full; each takes the user the
-- server verified (p_user) and checks that user's venue role itself
-- (venue.server_require_role, any staff; 42501 otherwise). Execute for
-- runout_server only.
--
-- Lock order, as 0006 and 0222: venue > table > rate > tab > order line >
-- menu item > table time. A checkout locks the tab (for no key update, so a
-- line add, a void, an edit, a start on the tab or a rename waits, then is
-- refused), then ends its running table time. The key is held by a
-- transaction advisory lock taken after the tab, so two checkouts with one
-- key on two tabs take turns; nothing else takes it.
--
-- What each function is for:
--   venue.business_day_of     the business day (date) an instant belongs to in a time zone, with the venue's cutoff hour: @runout/domain/venue's businessDayOf
--   server_checkout_begin     any staff: lock an open or paid tab, end its running table time, and answer it as checkout reads it
--   server_checkout_cash      any staff: the cash payment (rounded to 5 cents in CAD, tendered and change stored), its ledger rows and the tab's close in one step, the amounts checked; answers the receipt
--   server_checkout_close_empty  any staff: close a $0 tab with no payment, logged in venue.empty_tab_closes; answers the close
--   server_payment_by_key     any staff: what this venue did under a key: a payment (id, tab, method, tip, total, tendered), a $0 close (paymentId null, tab, closedAt), or null
--   server_payment_receipt    any staff: a payment's receipt, or null when the venue has no such payment
-- Refusals use @runout/domain/venue-pos's and venue-menu's words (TAB_PAID,
-- TAB_CLOSED, IDEMPOTENCY_KEY_USED, TENDERED_SHORT); a tab the venue doesn't
-- have raises 'No such tab at this venue.' (P0002), which the server answers
-- as not-found naming the field.
--
-- Depends on 0005, 0006, 0017, 0221 and 0222. Adds only: no existing table,
-- column or row is changed, and nothing changes for anon or authenticated. One
-- DO block, so it applies all at once or not at all; no begin/commit of its own
-- (the staging apply job wraps each file). Safe to run more than once.

do $migration$
begin
  -- ---------------------------------------------------------------------------
  -- Tables
  -- ---------------------------------------------------------------------------

  create table if not exists venue.payments (
    id uuid primary key default gen_random_uuid(),
    venue_id uuid not null,
    -- The tab (a session with no table) this pays.
    tab_id uuid not null,
    method text not null,
    status text not null,
    amount_cents integer not null,
    -- Always the venue's, held by a key as 0222's menu items are.
    currency text not null,
    -- The venue's tax rate when it was taken, so a later change moves no receipt.
    tax_rate_bp integer not null,
    -- POS5's card payments; null for cash.
    stripe_payment_intent_id text,
    -- The screen's, the same on every retry of one checkout.
    idempotency_key text not null,
    -- Cash only: what was handed over, and the change given back.
    tendered_cents integer,
    change_cents integer,
    created_by uuid references auth.users (id) on delete set null,
    created_at timestamptz not null default now(),
    succeeded_at timestamptz,
    -- So a ledger row can point at its payment and venue together.
    constraint payments_id_venue_id_key unique (id, venue_id),
    constraint payments_tab_at_venue foreign key (tab_id, venue_id) references venue.sessions (id, venue_id),
    constraint payments_venue_currency foreign key (venue_id, currency) references venue.venues (id, currency) on delete cascade,
    constraint payments_key_per_venue unique (venue_id, idempotency_key),
    constraint payments_intent_once unique (stripe_payment_intent_id),
    constraint payments_method_known check (method in ('cash', 'card')),
    constraint payments_status_known check (status in ('pending', 'succeeded', 'failed', 'cancelled')),
    constraint payments_amount_not_negative check (amount_cents >= 0),
    constraint payments_tax_rate_not_negative check (tax_rate_bp >= 0),
    constraint payments_key_shape check (idempotency_key ~ '^[A-Za-z0-9_-]{8,64}$'),
    constraint payments_succeeded_when check (status <> 'succeeded' or succeeded_at is not null),
    constraint payments_cash_tendered check (
      method <> 'cash'
      or (tendered_cents is not null and tendered_cents >= amount_cents and change_cents is not null and change_cents = tendered_cents - amount_cents)
    ),
    constraint payments_card_no_cash check (method <> 'card' or (tendered_cents is null and change_cents is null))
  );
  -- At most one open or succeeded payment per tab; a cancelled or failed one frees it.
  create unique index if not exists payments_one_open_per_tab on venue.payments (tab_id) where status in ('pending', 'succeeded');
  create index if not exists payments_by_venue on venue.payments (venue_id, created_at);

  create table if not exists venue.ledger_entries (
    id uuid primary key default gen_random_uuid(),
    venue_id uuid not null,
    payment_id uuid not null,
    tab_id uuid not null,
    -- Stored when written (venue.business_day_of at the payment's time), never worked out again.
    business_day date not null,
    kind text not null,
    -- Signed: a refund is negative, a rounding -2 to +2.
    amount_cents integer not null,
    currency text not null,
    created_at timestamptz not null default now(),
    constraint ledger_entries_payment_at_venue foreign key (payment_id, venue_id) references venue.payments (id, venue_id),
    constraint ledger_entries_tab_at_venue foreign key (tab_id, venue_id) references venue.sessions (id, venue_id),
    constraint ledger_entries_venue_currency foreign key (venue_id, currency) references venue.venues (id, currency) on delete cascade,
    constraint ledger_entries_kind_known check (kind in ('table_time', 'item', 'tax', 'tip', 'rounding', 'refund', 'comp', 'entry_fee_house', 'entry_fee_pot')),
    constraint ledger_entries_rounding_range check (kind <> 'rounding' or amount_cents between -2 and 2)
  );
  create index if not exists ledger_entries_by_payment on venue.ledger_entries (payment_id);
  create index if not exists ledger_entries_by_day on venue.ledger_entries (venue_id, business_day);

  create table if not exists venue.empty_tab_closes (
    id uuid primary key default gen_random_uuid(),
    venue_id uuid not null,
    tab_id uuid not null,
    idempotency_key text not null,
    closed_by uuid references auth.users (id) on delete set null,
    -- The tab's ended_at.
    closed_at timestamptz not null default now(),
    constraint empty_tab_closes_tab_once unique (tab_id),
    constraint empty_tab_closes_tab_at_venue foreign key (tab_id, venue_id) references venue.sessions (id, venue_id),
    constraint empty_tab_closes_key_per_venue unique (venue_id, idempotency_key),
    constraint empty_tab_closes_key_shape check (idempotency_key ~ '^[A-Za-z0-9_-]{8,64}$')
  );

  alter table venue.payments enable row level security;
  alter table venue.ledger_entries enable row level security;
  alter table venue.empty_tab_closes enable row level security;
  revoke all on table venue.payments from public, anon, authenticated, runout_server;
  revoke all on table venue.ledger_entries from public, anon, authenticated, runout_server;
  revoke all on table venue.empty_tab_closes from public, anon, authenticated, runout_server;

  -- ---------------------------------------------------------------------------
  -- The tables' own guards, for any write (owner only)
  -- ---------------------------------------------------------------------------

  -- A payment or a $0 close is for a tab, never for a table time's own row (its tab is the bill).
  create or replace function venue.check_payment_tab()
  returns trigger
  language plpgsql
  set search_path = ''
  as $fn$
  begin
    if exists (select 1 from venue.sessions s where s.id = new.tab_id and s.table_id is not null) then
      raise exception 'A payment is for a tab, not for table time.';
    end if;
    return new;
  end;
  $fn$;

  drop trigger if exists check_payment_tab on venue.payments;
  create trigger check_payment_tab
    before insert or update of tab_id on venue.payments
    for each row execute function venue.check_payment_tab();
  drop trigger if exists check_empty_close_tab on venue.empty_tab_closes;
  create trigger check_empty_close_tab
    before insert or update of tab_id on venue.empty_tab_closes
    for each row execute function venue.check_payment_tab();

  -- A payment that went through stays as it is. Only who took it may be
  -- cleared (on delete set null, when that user is deleted).
  create or replace function venue.keep_payment()
  returns trigger
  language plpgsql
  set search_path = ''
  as $fn$
  begin
    if old.status = 'succeeded' then
      if tg_op = 'DELETE'
         or (new.id, new.venue_id, new.tab_id, new.method, new.status, new.amount_cents, new.currency, new.tax_rate_bp,
             new.stripe_payment_intent_id, new.idempotency_key, new.tendered_cents, new.change_cents, new.created_at, new.succeeded_at)
            is distinct from
            (old.id, old.venue_id, old.tab_id, old.method, old.status, old.amount_cents, old.currency, old.tax_rate_bp,
             old.stripe_payment_intent_id, old.idempotency_key, old.tendered_cents, old.change_cents, old.created_at, old.succeeded_at)
         or (new.created_by is distinct from old.created_by and new.created_by is not null) then
        raise exception 'A payment that went through can''t be changed or deleted.';
      end if;
    end if;
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end;
  $fn$;

  drop trigger if exists keep_payment on venue.payments;
  create trigger keep_payment
    before update or delete on venue.payments
    for each row execute function venue.keep_payment();

  -- A ledger row is for its payment's tab, and a rounding row only for cash.
  create or replace function venue.check_ledger_entry()
  returns trigger
  language plpgsql
  set search_path = ''
  as $fn$
  declare
    v_payment venue.payments;
  begin
    select * into v_payment from venue.payments p where p.id = new.payment_id;
    if found and v_payment.tab_id <> new.tab_id then
      raise exception 'A ledger entry is for its payment''s tab.';
    end if;
    if found and new.kind = 'rounding' and v_payment.method <> 'cash' then
      raise exception 'Only cash is rounded to 5 cents.';
    end if;
    return new;
  end;
  $fn$;

  drop trigger if exists check_ledger_entry on venue.ledger_entries;
  create trigger check_ledger_entry
    before insert on venue.ledger_entries
    for each row execute function venue.check_ledger_entry();

  -- The ledger is append only, for everyone: no row is changed or taken away.
  create or replace function venue.keep_ledger()
  returns trigger
  language plpgsql
  set search_path = ''
  as $fn$
  begin
    raise exception 'The ledger is append only. Add a correcting entry instead.';
  end;
  $fn$;

  drop trigger if exists keep_ledger on venue.ledger_entries;
  create trigger keep_ledger
    before update or delete on venue.ledger_entries
    for each row execute function venue.keep_ledger();
  -- The same guard for emptying the whole table at once, run as a quoted
  -- statement: it adds a trigger and empties nothing.
  drop trigger if exists keep_ledger_whole on venue.ledger_entries;
  execute $fn$create trigger keep_ledger_whole before truncate on venue.ledger_entries for each statement execute function venue.keep_ledger()$fn$;

  -- ---------------------------------------------------------------------------
  -- Helpers (owner only). In plpgsql, so each names 0221's and 0222's helpers
  -- only when it runs.
  -- ---------------------------------------------------------------------------

  -- @runout/domain/venue's businessDayOf: the venue's wall clock, less the
  -- cutoff hour, is the day the instant belongs to.
  create or replace function venue.business_day_of(p_at timestamptz, p_timezone text, p_cutoff_hour integer)
  returns date
  language plpgsql
  stable
  set search_path = ''
  as $fn$
  begin
    if p_cutoff_hour is null or p_cutoff_hour < 0 or p_cutoff_hour > 23 then
      raise exception 'The business day''s cutoff must be a whole hour from 0 to 23.';
    end if;
    if p_at is null then
      return null;
    end if;
    return ((p_at at time zone p_timezone) - pg_catalog.make_interval(hours => p_cutoff_hour))::date;
  end;
  $fn$;

  -- @runout/domain/venue-pos's cashRoundingCents: to the nearest 5 cents (1 and 2 down, 3 and 4 up).
  create or replace function venue.cash_rounding_cents(p_cents bigint)
  returns integer
  language plpgsql
  immutable
  set search_path = ''
  as $fn$
  begin
    return case p_cents % 5 when 0 then 0 when 1 then -1 when 2 then -2 when 3 then 2 else 1 end;
  end;
  $fn$;

  -- An instant as ISO text in UTC, to the millisecond, as JavaScript's toISOString writes it.
  create or replace function venue.server_pos_iso(p_at timestamptz)
  returns text
  language plpgsql
  immutable
  set search_path = ''
  as $fn$
  begin
    return pg_catalog.to_char(p_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  end;
  $fn$;

  -- A tab as checkout reads it: 0222's tab with its lines, the venue's tax
  -- rate, currency and time zone, and its succeeded payment, if any.
  create or replace function venue.server_checkout_tab_json(p_venue uuid, p_tab uuid)
  returns jsonb
  language plpgsql
  stable
  set search_path = ''
  as $fn$
  begin
    return venue.server_menu_tab_json(p_venue, p_tab) || (
      select pg_catalog.jsonb_build_object(
        'taxRateBp', v.tax_rate_bp,
        'venueCurrency', v.currency,
        'timezone', v.timezone,
        'paymentId', (select p.id::text from venue.payments p where p.tab_id = p_tab and p.venue_id = p_venue and p.status = 'succeeded' limit 1)
      )
        from venue.venues v where v.id = p_venue
    );
  end;
  $fn$;

  -- A payment as its receipt reads it: what was written (the payment, its
  -- ledger rows by kind, the tab's table time and its lines), never worked out
  -- again. Null for a payment the venue doesn't have.
  create or replace function venue.server_payment_receipt_json(p_venue uuid, p_payment uuid)
  returns jsonb
  language plpgsql
  stable
  set search_path = ''
  as $fn$
  declare
    v_payment venue.payments;
  begin
    select * into v_payment from venue.payments p where p.id = p_payment and p.venue_id = p_venue;
    if not found then
      return null;
    end if;
    return (
      select pg_catalog.jsonb_build_object(
        'paymentId', v_payment.id::text,
        'venueId', v.id::text,
        'venueName', v.name,
        'timezone', v.timezone,
        'tabId', v_payment.tab_id::text,
        'tabLabel', t.label,
        'method', v_payment.method,
        'status', v_payment.status,
        'currency', v_payment.currency,
        'taxRateBp', v_payment.tax_rate_bp,
        'tableCents', coalesce((select sum(l.amount_cents) from venue.ledger_entries l where l.payment_id = v_payment.id and l.kind = 'table_time'), 0),
        'itemsCents', coalesce((select sum(l.amount_cents) from venue.ledger_entries l where l.payment_id = v_payment.id and l.kind = 'item'), 0),
        'taxCents', coalesce((select sum(l.amount_cents) from venue.ledger_entries l where l.payment_id = v_payment.id and l.kind = 'tax'), 0),
        'tipCents', coalesce((select sum(l.amount_cents) from venue.ledger_entries l where l.payment_id = v_payment.id and l.kind = 'tip'), 0),
        'roundingCents', coalesce((select sum(l.amount_cents) from venue.ledger_entries l where l.payment_id = v_payment.id and l.kind = 'rounding'), 0),
        'totalCents', v_payment.amount_cents,
        'tenderedCents', v_payment.tendered_cents,
        'changeCents', v_payment.change_cents,
        'paidAtMs', venue.server_floor_ms(coalesce(v_payment.succeeded_at, v_payment.created_at)),
        'businessDay', (select min(l.business_day)::text from venue.ledger_entries l where l.payment_id = v_payment.id),
        'tableTimes', coalesce(
          (select pg_catalog.jsonb_agg(venue.server_floor_table_time_json(s) order by s.started_at, s.id)
             from venue.sessions s where s.tab_id = v_payment.tab_id),
          '[]'::jsonb),
        'lines', venue.server_menu_lines_json(p_venue, array[v_payment.tab_id])
      )
        from venue.venues v join venue.sessions t on t.id = v_payment.tab_id
       where v.id = p_venue
    );
  end;
  $fn$;

  -- What this venue did under a key: a payment, a $0 close, or null.
  create or replace function venue.server_payment_by_key_json(p_venue uuid, p_key text)
  returns jsonb
  language plpgsql
  stable
  set search_path = ''
  as $fn$
  declare
    v_payment venue.payments;
    v_close venue.empty_tab_closes;
  begin
    select * into v_payment from venue.payments p where p.venue_id = p_venue and p.idempotency_key = p_key;
    if found then
      return pg_catalog.jsonb_build_object(
        'paymentId', v_payment.id::text,
        'tabId', v_payment.tab_id::text,
        'method', v_payment.method,
        'status', v_payment.status,
        'tipCents', coalesce((select sum(l.amount_cents) from venue.ledger_entries l where l.payment_id = v_payment.id and l.kind = 'tip'), 0),
        'totalCents', v_payment.amount_cents,
        'tenderedCents', v_payment.tendered_cents
      );
    end if;
    select * into v_close from venue.empty_tab_closes c where c.venue_id = p_venue and c.idempotency_key = p_key;
    if found then
      return pg_catalog.jsonb_build_object(
        'paymentId', null,
        'tabId', v_close.tab_id::text,
        'tabLabel', (select s.label from venue.sessions s where s.id = v_close.tab_id),
        'closedAt', venue.server_pos_iso(v_close.closed_at)
      );
    end if;
    return null;
  end;
  $fn$;

  -- The checks both checkout functions make, in this order: the key (used by
  -- a payment or a close here), then the tab's state (paid, closed, a clock
  -- still running). The tab is locked (for no key update) and returned.
  create or replace function venue.server_checkout_lock(p_venue uuid, p_tab uuid, p_key text)
  returns venue.sessions
  language plpgsql
  volatile
  set search_path = ''
  as $fn$
  declare
    v_tab venue.sessions;
  begin
    if p_key is null or p_key !~ '^[A-Za-z0-9_-]{8,64}$' then
      raise exception 'A payment key is 8 to 64 letters, digits, - or _.';
    end if;
    select * into v_tab from venue.sessions s where s.id = p_tab and s.venue_id = p_venue and s.table_id is null for no key update;
    if not found then
      raise exception 'No such tab at this venue.' using errcode = 'no_data_found';
    end if;
    -- One key, one checkout at a time, across tabs (after the tab, as the lock order says).
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('venue-pos:' || p_venue::text || ':' || p_key, 0));
    if exists (select 1 from venue.payments p where p.venue_id = p_venue and p.idempotency_key = p_key)
       or exists (select 1 from venue.empty_tab_closes c where c.venue_id = p_venue and c.idempotency_key = p_key) then
      raise exception 'That payment key was already used for a different payment. Start the checkout again.';
    end if;
    if exists (select 1 from venue.payments p where p.tab_id = p_tab and p.status = 'succeeded') then
      raise exception 'That tab is already paid.';
    end if;
    if v_tab.ended_at is not null then
      raise exception 'That tab is closed. Nothing can be added to it or taken off it.';
    end if;
    if exists (select 1 from venue.sessions s where s.tab_id = p_tab and s.ended_at is null) then
      raise exception 'Table time is still running on this tab. Start the checkout again.';
    end if;
    return v_tab;
  end;
  $fn$;

  -- ---------------------------------------------------------------------------
  -- Checkout (any staff)
  -- ---------------------------------------------------------------------------

  -- Locks the tab, ends any table time still running on it at the database's
  -- clock (0006's lock order: the tab, then its table time), and answers the
  -- tab as checkout reads it. A closed or paid tab is answered as it is.
  create or replace function public.server_checkout_begin(p_venue uuid, p_user uuid, p_tab uuid)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  declare
    v_tab venue.sessions;
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner', 'manager', 'staff']);
    select * into v_tab from venue.sessions s where s.id = p_tab and s.venue_id = p_venue and s.table_id is null for no key update;
    if not found then
      raise exception 'No such tab at this venue.' using errcode = 'no_data_found';
    end if;
    if v_tab.ended_at is null and exists (select 1 from venue.sessions s where s.tab_id = p_tab and s.ended_at is null) then
      perform pg_catalog.set_config('request.jwt.claim.sub', p_user::text, true);
      update venue.sessions s set ended_at = now() where s.tab_id = p_tab and s.ended_at is null;
    end if;
    return venue.server_checkout_tab_json(p_venue, p_tab);
  end;
  $fn$;

  -- The cash payment, its ledger rows and the tab's close, in one step. The
  -- server worked the amounts out (@runout/domain/venue-pos's
  -- tabCheckoutTotals); they are checked again here, all but table time,
  -- whose cents are the server's (begin stopped its clock).
  create or replace function public.server_checkout_cash(p_venue uuid, p_user uuid, p_tab uuid, p_key text, p_tip_cents integer, p_table_cents integer, p_items_cents integer, p_tax_cents integer, p_rounding_cents integer, p_total_cents integer, p_tendered_cents integer)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  declare
    v_tab venue.sessions;
    v_venue venue.venues;
    v_items bigint;
    v_before bigint;
    v_rounding integer;
    v_payment uuid;
    v_day date;
    v_constraint text;
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner', 'manager', 'staff']);
    v_tab := venue.server_checkout_lock(p_venue, p_tab, p_key);
    select * into v_venue from venue.venues v where v.id = p_venue;

    -- The amounts: whole cents, 0 or more (the rounding aside), adding up.
    if p_tip_cents is null or p_table_cents is null or p_items_cents is null or p_tax_cents is null
       or p_rounding_cents is null or p_total_cents is null or p_tendered_cents is null
       or p_tip_cents < 0 or p_table_cents < 0 or p_items_cents < 0 or p_tax_cents < 0 or p_total_cents < 0 or p_tendered_cents < 0 then
      raise exception 'A checkout''s amounts are whole cents, 0 or more.';
    end if;
    select coalesce(sum(l.quantity::bigint * l.unit_price_cents), 0) into v_items
      from venue.order_lines l where l.tab_id = p_tab and l.venue_id = p_venue and l.removed_at is null;
    if p_items_cents <> v_items then
      raise exception 'The items are not the lines on this tab.';
    end if;
    -- taxCents: on table time plus items, rounded once, halves up.
    if p_tax_cents <> ((p_table_cents::bigint + p_items_cents) * v_venue.tax_rate_bp + 5000) / 10000 then
      raise exception 'The tax is not % basis points of the table time and items, rounded once.', v_venue.tax_rate_bp;
    end if;
    if p_table_cents::bigint + p_items_cents + p_tip_cents = 0 then
      raise exception 'This tab comes to nothing. Close it with no payment.';
    end if;
    v_before := p_table_cents::bigint + p_items_cents + p_tax_cents + p_tip_cents;
    v_rounding := case when v_venue.currency = 'CAD' then venue.cash_rounding_cents(v_before) else 0 end;
    if p_rounding_cents <> v_rounding then
      raise exception 'The cash rounding is not to the nearest 5 cents of the total.';
    end if;
    if p_total_cents <> v_before + v_rounding then
      raise exception 'The total is not the table time, items, tax, tip and rounding added up.';
    end if;
    if p_tendered_cents < p_total_cents then
      raise exception 'The cash handed over is less than the total.';
    end if;

    begin
      insert into venue.payments (venue_id, tab_id, method, status, amount_cents, currency, tax_rate_bp, idempotency_key, tendered_cents, change_cents, created_by, succeeded_at)
      values (p_venue, p_tab, 'cash', 'succeeded', p_total_cents, v_venue.currency, v_venue.tax_rate_bp, p_key, p_tendered_cents, p_tendered_cents - p_total_cents, p_user, now())
      returning id into v_payment;
    exception
      when unique_violation then
        get stacked diagnostics v_constraint = constraint_name;
        if v_constraint = 'payments_one_open_per_tab' then
          raise exception 'That tab is already paid.';
        end if;
        raise exception 'That payment key was already used for a different payment. Start the checkout again.';
    end;

    v_day := venue.business_day_of(now(), v_venue.timezone, v_venue.day_cutoff_hour);
    insert into venue.ledger_entries (venue_id, payment_id, tab_id, business_day, kind, amount_cents, currency)
    select p_venue, v_payment, p_tab, v_day, x.kind, x.cents, v_venue.currency
      from (values (1, 'table_time', p_table_cents), (2, 'item', p_items_cents), (3, 'tax', p_tax_cents), (4, 'tip', p_tip_cents), (5, 'rounding', p_rounding_cents)) as x (n, kind, cents)
     where x.cents <> 0
     order by x.n;

    -- Close the tab as the old path does: change_session stamps the clock and who closed it.
    perform pg_catalog.set_config('request.jwt.claim.sub', p_user::text, true);
    update venue.sessions s set ended_at = now() where s.id = p_tab;
    return venue.server_payment_receipt_json(p_venue, v_payment);
  end;
  $fn$;

  -- A $0 tab (no line on it, no table time billed) closed with no payment and no ledger row, logged.
  create or replace function public.server_checkout_close_empty(p_venue uuid, p_user uuid, p_tab uuid, p_key text)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  declare
    v_tab venue.sessions;
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner', 'manager', 'staff']);
    v_tab := venue.server_checkout_lock(p_venue, p_tab, p_key);
    -- Anything owed: a line still on it, or table time that billed at least half a cent at its highest price.
    if exists (select 1 from venue.order_lines l where l.tab_id = p_tab and l.venue_id = p_venue and l.removed_at is null)
       or exists (
         select 1 from venue.sessions s
          where s.tab_id = p_tab
            and greatest(s.hourly_cents, coalesce(s.peak_hourly_cents, 0))::numeric * extract(epoch from (s.ended_at - s.started_at)) * 2 >= 3600) then
      raise exception 'This tab has something owed on it. Take payment for it instead.';
    end if;
    perform pg_catalog.set_config('request.jwt.claim.sub', p_user::text, true);
    update venue.sessions s set ended_at = now() where s.id = p_tab returning * into v_tab;
    begin
      insert into venue.empty_tab_closes (venue_id, tab_id, idempotency_key, closed_by, closed_at)
      values (p_venue, p_tab, p_key, p_user, v_tab.ended_at);
    exception
      when unique_violation then
        raise exception 'That payment key was already used for a different payment. Start the checkout again.';
    end;
    return pg_catalog.jsonb_build_object('tabId', v_tab.id::text, 'tabLabel', v_tab.label, 'closedAt', venue.server_pos_iso(v_tab.ended_at));
  end;
  $fn$;

  -- ---------------------------------------------------------------------------
  -- Reads (any staff). Plain reads: they never wait on a checkout.
  -- ---------------------------------------------------------------------------

  create or replace function public.server_payment_by_key(p_venue uuid, p_user uuid, p_key text)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner', 'manager', 'staff']);
    return venue.server_payment_by_key_json(p_venue, p_key);
  end;
  $fn$;

  create or replace function public.server_payment_receipt(p_venue uuid, p_user uuid, p_payment uuid)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  begin
    perform venue.server_require_role(p_venue, p_user, array['owner', 'manager', 'staff']);
    return venue.server_payment_receipt_json(p_venue, p_payment);
  end;
  $fn$;

  -- ---------------------------------------------------------------------------
  -- Grants
  -- ---------------------------------------------------------------------------

  -- The guards and helpers are their owner's alone.
  revoke all on function venue.check_payment_tab() from public, anon, authenticated, runout_server;
  revoke all on function venue.keep_payment() from public, anon, authenticated, runout_server;
  revoke all on function venue.check_ledger_entry() from public, anon, authenticated, runout_server;
  revoke all on function venue.keep_ledger() from public, anon, authenticated, runout_server;
  revoke all on function venue.business_day_of(timestamptz, text, integer) from public, anon, authenticated, runout_server;
  revoke all on function venue.cash_rounding_cents(bigint) from public, anon, authenticated, runout_server;
  revoke all on function venue.server_pos_iso(timestamptz) from public, anon, authenticated, runout_server;
  revoke all on function venue.server_checkout_tab_json(uuid, uuid) from public, anon, authenticated, runout_server;
  revoke all on function venue.server_payment_receipt_json(uuid, uuid) from public, anon, authenticated, runout_server;
  revoke all on function venue.server_payment_by_key_json(uuid, text) from public, anon, authenticated, runout_server;
  revoke all on function venue.server_checkout_lock(uuid, uuid, text) from public, anon, authenticated, runout_server;

  -- Supabase's default privileges hand every new function in public to anon,
  -- authenticated and service_role, so each is taken back by name.
  revoke all on function public.server_checkout_begin(uuid, uuid, uuid) from public, anon, authenticated, runout_server;
  revoke all on function public.server_checkout_cash(uuid, uuid, uuid, text, integer, integer, integer, integer, integer, integer, integer) from public, anon, authenticated, runout_server;
  revoke all on function public.server_checkout_close_empty(uuid, uuid, uuid, text) from public, anon, authenticated, runout_server;
  revoke all on function public.server_payment_by_key(uuid, uuid, text) from public, anon, authenticated, runout_server;
  revoke all on function public.server_payment_receipt(uuid, uuid, uuid) from public, anon, authenticated, runout_server;
  grant execute on function public.server_checkout_begin(uuid, uuid, uuid) to runout_server;
  grant execute on function public.server_checkout_cash(uuid, uuid, uuid, text, integer, integer, integer, integer, integer, integer, integer) to runout_server;
  grant execute on function public.server_checkout_close_empty(uuid, uuid, uuid, text) to runout_server;
  grant execute on function public.server_payment_by_key(uuid, uuid, text) to runout_server;
  grant execute on function public.server_payment_receipt(uuid, uuid, uuid) to runout_server;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    execute 'revoke all on table venue.payments from service_role';
    execute 'revoke all on table venue.ledger_entries from service_role';
    execute 'revoke all on table venue.empty_tab_closes from service_role';
    execute 'revoke all on function venue.check_payment_tab() from service_role';
    execute 'revoke all on function venue.keep_payment() from service_role';
    execute 'revoke all on function venue.check_ledger_entry() from service_role';
    execute 'revoke all on function venue.keep_ledger() from service_role';
    execute 'revoke all on function venue.business_day_of(timestamptz, text, integer) from service_role';
    execute 'revoke all on function venue.cash_rounding_cents(bigint) from service_role';
    execute 'revoke all on function venue.server_pos_iso(timestamptz) from service_role';
    execute 'revoke all on function venue.server_checkout_tab_json(uuid, uuid) from service_role';
    execute 'revoke all on function venue.server_payment_receipt_json(uuid, uuid) from service_role';
    execute 'revoke all on function venue.server_payment_by_key_json(uuid, text) from service_role';
    execute 'revoke all on function venue.server_checkout_lock(uuid, uuid, text) from service_role';
    execute 'revoke all on function public.server_checkout_begin(uuid, uuid, uuid) from service_role';
    execute 'revoke all on function public.server_checkout_cash(uuid, uuid, uuid, text, integer, integer, integer, integer, integer, integer, integer) from service_role';
    execute 'revoke all on function public.server_checkout_close_empty(uuid, uuid, uuid, text) from service_role';
    execute 'revoke all on function public.server_payment_by_key(uuid, uuid, text) from service_role';
    execute 'revoke all on function public.server_payment_receipt(uuid, uuid, uuid) from service_role';
  end if;
end;
$migration$;
