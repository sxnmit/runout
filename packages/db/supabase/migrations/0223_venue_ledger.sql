-- POS4 (journey 10, /tmp/team/pos-slices.md; issues #56 and #57 on the server
-- path): the ledger and the cash checkout, through our own server routes
-- (packages/api/src/server/venue-pos-handle.ts). The contract, with every
-- rule, is packages/api/src/venue-pos-contract.ts.
--
-- TEST-FIRST STUB (Team C Tester). This file gives the shape only: the five
-- public functions and the business-day helper with their arguments, security
-- definer (the helper: owner only), search_path '', execute for runout_server
-- only; every body raises 0A000. The Builder adds, in this same DO block:
--   - venue.payments (with tendered_cents and change_cents for cash),
--     venue.ledger_entries (kinds include rounding, -2 to +2, cash only) and
--     venue.empty_tab_closes (the log of $0 tabs closed with no payment)
--     (columns, checks, keys and indexes in the contract), row level security
--     on, no policy, no grant to
--     anon, authenticated or runout_server (runout_server still has nothing in
--     the venue schema: 0017, Sunny's box 8);
--   - at most one pending or succeeded payment per tab (a partial unique
--     index), the key unique per venue (across payments and $0 closes), the
--     currency of every row the venue's;
--   - the ledger append only: a trigger refuses any update, delete or
--     truncate of venue.ledger_entries, by anyone, with LEDGER_APPEND_ONLY; a
--     trigger refuses any change to a succeeded payment, or deleting one,
--     with PAYMENT_LOCKED (@runout/domain/venue-pos);
--   - the bodies below, each checking the caller's role first with
--     venue.server_require_role (any staff; 42501 otherwise), taking locks in
--     the contract's order (venue > table > rate > tab > order line > menu
--     item > table time), and refusing in @runout/domain/venue-pos's and
--     venue-menu's words;
--   - nothing of 0221 or 0222 replaced (their tests rerun them and check every
--     function's md5).
--
-- What each function is for:
--   venue.business_day_of     the business day (date) an instant belongs to in a time zone, with the venue's cutoff hour: @runout/domain/venue's businessDayOf
--   server_checkout_begin     any staff: lock an open or paid tab, end its running table time, and answer it as checkout reads it
--   server_checkout_cash      any staff: the cash payment (rounded to 5 cents, tendered and change stored), its ledger rows and the tab's close in one step, the amounts checked; answers the receipt
--   server_checkout_close_empty  any staff: close a $0 tab with no payment, logged in venue.empty_tab_closes; answers the close
--   server_payment_by_key     any staff: what this venue did under a key: a payment (id, tab, method, tip, total, tendered), a $0 close (paymentId null, tab, closedAt), or null
--   server_payment_receipt    any staff: a payment's receipt, or null when the venue has no such payment
--
-- Depends on 0005, 0006, 0017, 0221 and 0222. Adds only: no existing table,
-- column or row is changed, and nothing changes for anon or authenticated. One
-- DO block, so it applies all at once or not at all; no begin/commit of its own
-- (the staging apply job wraps each file). Safe to run more than once.

do $migration$
begin
  create or replace function venue.business_day_of(p_at timestamptz, p_timezone text, p_cutoff_hour integer)
  returns date
  language plpgsql
  stable
  set search_path = ''
  as $fn$
  begin
    raise exception 'POS4: venue.business_day_of is not built yet' using errcode = 'feature_not_supported';
  end;
  $fn$;

  create or replace function public.server_checkout_begin(p_venue uuid, p_user uuid, p_tab uuid)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  begin
    raise exception 'POS4: public.server_checkout_begin is not built yet' using errcode = 'feature_not_supported';
  end;
  $fn$;

  create or replace function public.server_checkout_cash(p_venue uuid, p_user uuid, p_tab uuid, p_key text, p_tip_cents integer, p_table_cents integer, p_items_cents integer, p_tax_cents integer, p_rounding_cents integer, p_total_cents integer, p_tendered_cents integer)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  begin
    raise exception 'POS4: public.server_checkout_cash is not built yet' using errcode = 'feature_not_supported';
  end;
  $fn$;

  create or replace function public.server_checkout_close_empty(p_venue uuid, p_user uuid, p_tab uuid, p_key text)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  begin
    raise exception 'POS4: public.server_checkout_close_empty is not built yet' using errcode = 'feature_not_supported';
  end;
  $fn$;

  create or replace function public.server_payment_by_key(p_venue uuid, p_user uuid, p_key text)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
  as $fn$
  begin
    raise exception 'POS4: public.server_payment_by_key is not built yet' using errcode = 'feature_not_supported';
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
    raise exception 'POS4: public.server_payment_receipt is not built yet' using errcode = 'feature_not_supported';
  end;
  $fn$;

  revoke all on function venue.business_day_of(timestamptz, text, integer) from public, anon, authenticated, runout_server;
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
    execute 'revoke all on function venue.business_day_of(timestamptz, text, integer) from service_role';
    execute 'revoke all on function public.server_checkout_begin(uuid, uuid, uuid) from service_role';
    execute 'revoke all on function public.server_checkout_cash(uuid, uuid, uuid, text, integer, integer, integer, integer, integer, integer, integer) from service_role';
    execute 'revoke all on function public.server_checkout_close_empty(uuid, uuid, uuid, text) from service_role';
    execute 'revoke all on function public.server_payment_by_key(uuid, uuid, text) from service_role';
    execute 'revoke all on function public.server_payment_receipt(uuid, uuid, uuid) from service_role';
  end if;
end;
$migration$;
