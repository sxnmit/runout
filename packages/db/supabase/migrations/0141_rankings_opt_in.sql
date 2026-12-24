-- Rankings are opt-in (Team C, block 0140-0159). Quebec's Law 25 asks for
-- privacy by default: a player's name, rating and results go on public
-- leaderboards only after the player turns that on, and turning it off takes
-- them off again. 0140 kept everyone listed unless they had a "hidden" row;
-- from here a player is listed only while rating_privacy holds public = true
-- for them. No row (never chose) means hidden, and so does a new row that
-- names no choice.
--
-- Existing rows stay as they are: 0140 only wrote a row when a player chose
-- (PATCH /api/v1/rankings/me), so a true row is a choice the player made.
-- updated_at keeps when they last chose.
-- Changes a default only. Safe to run more than once.

alter table public.rating_privacy alter column public set default false;
comment on column public.rating_privacy.public is
  'true only after the player chose to be on public leaderboards; no row or false means hidden (opt-in, Law 25).';
