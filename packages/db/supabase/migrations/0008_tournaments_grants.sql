-- Runout v8: the public key can only read public.tournaments.
-- Run 0001 to 0007 first, then this. Whenever any of them changes, run all of
-- them again in number order.
--
-- 0001 grants select on public.tournaments to anon and authenticated but never
-- takes back Supabase's default grant of every privilege on a new table, so
-- both roles also held insert, update, delete, truncate, references and
-- trigger. Row level security stopped the writes, but one stray policy would
-- have opened them. This takes back everything and grants select again.
-- Saves still work: save_tournament and the other functions that write the
-- table run as their owner (security definer), not as the caller.
-- No row is changed. Safe to run more than once.

-- One statement, so the live view never sees a moment without select.
do $$
begin
  revoke all on public.tournaments from public, anon, authenticated;
  grant select on public.tournaments to anon, authenticated;
end
$$;
