# 0039: Team sign-up brought up to date with dev (#80)

Status: assumed (small), by the Fixer on Dec 24, carried out in PR #80. The product decisions about team sign-up itself (who can ask again, restores, limits, which names are refused) are in the PR's description and were made on Dec 13 and 14; this record covers only what changed when the branch took ten days of dev.

## Decisions

- Small D-T01: the migration is renumbered from 0009 to 0226 (`0226_team_signups.sql`), the next free number after 0225, which #76 may take. Staging never ran the old 0009 (its history has no 0009, checked Dec 24), so nothing there needs fixing by hand. 0009 stays in `WAITING_FOR` as unused for good, like 0015. 0226 sits in the venue point of sale's block (0221 to 0239, decisions.md Dec 23), so `BLOCK_STARTS` gains 221 with blocks ending at 240, as POS4's branch already has, and 0221 to 0225 are in `WAITING_FOR` until they land. `migrationOrder` now skips waiting numbers after a block's start, so a number inside a block can wait too; nothing below a block changes.
- Small D-T02: a cancelled event (0010) takes no new team requests and no restores, the same rule 0010's trigger gives player sign-ups. `register_team` and a restore read the event row `for share` after the team settings row, the order `delete_event` already takes, so a cancel being saved is waited for and never deadlocks. Declining still works while cancelled. Every phone hears "This event was cancelled", whether it asked before or not. The public page shows the cancelled notice instead of the form, and the director's Sign-ups tab hides Add team and Restore while cancelled, as the Teams tab hides Add a team.
- Small D-T03: team names are cleaned and checked by the player sign-up's own `cleanName` and `hasHiddenCharacters` (Unicode NFC, lone surrogates refused, on top of the old list), and the action sends the cleaned names. Dev's sign-up code already said its list was the same as #80's.
- Small D-T04: team sign-up keeps calling its database functions straight from the page, the way a player's own sign-up (`my_signup`, `cancel_signup`) still does on dev, and is not moved onto server routes here. Moving it is its own slice (a server route, store methods and `runout_server` grants), left as a follow-up so this pull request stays a merge.
- Small D-T05: the five public team functions now pin `search_path` to `''`, as dev's lesson check asks of every security definer function outside the old allowlist; every name in them was already written in full.

## Not done here

- Team sign-up on the phone app: phone team events still say team sign-ups aren't available. That screen can call the same functions once this is on dev.
- Account linking: team requests carry no private code, so a captain can't link a request to their account. Player sign-ups are unchanged.
