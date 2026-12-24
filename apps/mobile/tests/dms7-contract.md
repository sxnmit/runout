# DMS7 contract: team events on the phone

Test-first slice. Written by the Team C Tester, 2026-12-23, from /tmp/team/phone-slices.md v2 ("Director mode build slices" > DMS7), on `agent/dms6-lifecycle-export` f4510a0 (DMS1, DMS5, DMS6 built). Rules: `packages/domain/src/teams.ts` and `lifecycle.ts` as on that commit (same as `origin/dev` 5d7edf0). The web reference is `apps/events/components/team-director.tsx` (TeamDirector, TeamsTab, TeamCard, TeamForm, MoneyTab, SettingsTab, its EventActions wiring), `apps/events/app/page.tsx` (the "Team event" create) and `apps/events/lib/use-event.ts` (share links).

The rule for this slice: the phone does exactly what the web team director does today. Same domain functions, same save route (DMS1's sync, `PUT/GET /api/v1/events/:id` with `kind: "team"`), same words, nothing new. What the web team director does today is registration, payments and the budget. It has no matches, results or sign-ups from a shared link (see open questions 1 and 2).

This commit has the acceptance lines, the interfaces, failing tests and stubs that only throw "DMS7: ... is not built yet" (constants are left empty). No implementation. The Builder fills the stubs until every test passes, without changing what a test means (a test that looks wrong goes back to the Tester with the reason).

## Acceptance lines and the tests that cover them

| # | Line (slice text, narrowed to what the web does) | Tests |
| --- | --- | --- |
| A1 | Create a team event, add, edit, withdraw, reinstate and delete teams, take deposits and balances, set fees, cap, SL cap, prizes, costs and the event's details: the same words, buttons, order and outcome as the web for the same taps. "Start, enter results" is not in the web or the domain (open question 1). | dms7-teams (all 18), dms7-money (all 13), dms7-sync: create (3) |
| A2 | Team sign-ups from the shared link appear on the phone. | None: blocked on `agent/team-signup` (open question 2). |
| A3 | Offline and refused saves behave as DMS1's acceptance 1 to 3, for a team event; what players get is `toPublic`'s copy. | dms7-sync: offline restart, lost reply, wrong key, invalid, stale, public copy |
| A4 | The team director link opens the team screens, not the lives screens, from every way in. | dms7-open (all 4), dms7-screens: team shell redirect, lives shell redirect, events list |
| A5 | Cancel, reopen, remove and delete work for team events as the web wires them; the results export is hidden (the web has none for teams, see decisions). | dms7-manage (all 11), dms7-screens: no export |
| W | Screens are wired to the tested modules, change the event only through apply, and work out no rule or money themselves. | dms7-screens (all 11) |

Count at this commit: 66 new tests, all in apps/mobile: teams 18, money 13, sync 9, open 4, manage 11, screens 11. 5 pass on the stubs and stay as guards: DMS6's removeHere and deleteEverywhere (2 delete tests) already work on a team event, the no-export check (no team screens yet), and the plain-import check. 61 fail. Every behaviour test was checked against a throwaway reference build (not committed): all 57 non-screen tests passed there and mobile typecheck was clean, so a failure means missing code, not a wrong test. The 234 earlier mobile tests still pass on this commit. Run: `node --test --test-concurrency=1 tests/dms7-*.test.ts` in apps/mobile.

## Interfaces the Builder implements

All three logic modules are plain `.ts` with no React Native, Expo or React import, so Node runs them. Screens change the copy only through `useOpenDirectorEvent().apply(step)` and the shell's Undo (DMS1), never `store.save`. A step always works on the copy it is handed (`(x) => addTeam(x, ...)`), never on a copy it captured, so a step built before a cancel is refused by the domain after it.

### components/director/team/team-view.ts

- `isTeamEvent(t)`: `t.kind === "team"`.
- `teamTabs(e)`: Teams (count not withdrawn), Money, Settings, as `{ name, label }`. `teamHeader(e)`: "Registration" or "Cancelled", "<secured> of <max> spots", "$<collected> in".
- `TEAM_STATUS`: the web's STATUS labels, `tone` = its tag class (`none` for withdrawn's empty class).
- `teamsTab(e)`: `canAdd` (not cancelled), "Add a team", `fullNote` (the web's toast when no spot is left; the form still opens), the spots line, the empty line, and `cards` sorted as the web (pending, deposit, paid, withdrawn, then createdAt). A card: roster, `teamSl`, the private line (captain, contact, notes joined with " · ", null when empty), "Paid $X of $Y", "owes $N" (not when withdrawn), and `actions` in the web's order: Take deposit $D (to deposit) or Take balance $B, Edit (step null), Withdraw or Reinstate (danger), Delete (danger, only when nothing paid). Steps: `recordPayment`, `setWithdrawn`, `removeTeam`.
- Form: `TeamDraft`, `blankDraft(size)`, `draftFrom(team)`, `draftInput(draft)` (the web's toInput: empty SL is NaN), `slText(typed)` (digits, one at most), `FORM_LABELS`, `teamForm(e, draft, editing, tried)` (heading, SL total against the cap, `validateTeam`'s errors, the first one only once tried, Add team / Save team, pay options Nothing / Deposit / Full for a new team only), `formStep(e, draft, editing, pay, rng?)` (refused with the first error, else `updateTeam` or `addTeam(x, input, pay, rng)`).
- Money: `teamMoneyView(e)` from `money(e)`: top lines, Where you stand lines with the web's minus sign (U+2212) and Left over today's tone (warn below zero, ok otherwise), the break-even line, Who owes what (with the contact, director only), the held-from-withdrawn line. `prizeLabel(i)`, `prizeChange(e, i, text)`.
- Fields: `FieldChange` = none / error / save (as DMS5's settingChange: empty or same is none, a typo is `parseWhole`'s words). `TEAM_NUMBER_FIELDS` (team fee, deposit, team cap, max combined SL, other costs, with the web's rules: money fields at most `MAX_DOLLARS`), `numberChange(e, field, text)`; `TEAM_TEXT_FIELDS`, `textChange(e, field, text)` (the web's TextField: any different text is `updateEvent`, which keeps an emptied name). `updateEvent`'s refusals (a cap below the teams holding spots) come back through apply.
- Links: `LINKS` (the web's labels and privacy sentence; "Share director link" and a director note in place of "Copy director link"), `teamLinks(id, key)` (`https://LINK_HOST/live/<id>` and `https://LINK_HOST/team/<id>` with the key set through `URL.hash`, since DMS1's secrets check bans the literal in director files), `shareTeamLink(sharer, link)` (DMS6's FileSharer `shareText`; null or `SHARE_FAILED`).

### components/director/team/team-manage.ts

- `teamManageMenu(e)`: Reopen when cancelled, else Cancel (always, as the web's `canCancel`); then Remove from this phone, Delete the event (danger). No Finish, no End early.
- `teamCancelQuestion(e)` (DMS6's words), `teamCancelStep(reason)` = `cancelEvent`, `teamReopenStep()` = `reopenEvent`. The banner is DMS6's `cancelledBanner` / `CancelledBanner`.
- `teamRemoveQuestion(saved)`: DMS6's `removeQuestion` words. The remove itself is DMS6's `removeHere`.
- `teamDeleteQuestion(saved, typed)`: DMS6's `deleteQuestion` words, with money held = `money(e).collected + heldFromWithdrawn` (the web's `moneyHeld`) and "cancel it instead" whenever not cancelled. The delete itself is DMS6's `deleteEverywhere` (lib/director/delete.ts, `delete_event`).

### components/director/team/create-team.ts

- `TEAM_CREATE` (the web's words), `TEAM_NO_ROOM` (decided below), `createTeam({ store, rng, newKey }, { name, date })`: `createTeamEvent` with `rng`, kept with `newKey()` at rev 0, unsent, no undo; sends nothing; answers `{ ok, id, path: directorPath(id, "team") }`. The team shell's open (DMS1's controller) sends the first save, as the web leaves it to the director screen.

### Small edits outside the owned files

- `lib/director/events-here.ts` (DMS1): `directorPath(id, kind = "lives")` gives `/director/team/<id>` for a team event. This commit only adds the parameter (unread) so the tests compile.
- `app/director/index.tsx` (DMS1): open with `directorPath(result.eventId, result.kind)` and `directorPath(row.id, row.kind)`; a "New team event" link to `/director/team/new`.
- `app/director/[id]/_layout.tsx` (DMS1/DMS6): a team copy redirects to `directorPath(id, "team")`; the "Team events open in a browser for now" line goes.

### Screens (owned: app/director/team/*, components/director/team/*)

- `app/director/team/[id]/_layout.tsx`: `useDirectorEvent`, a lives copy redirects to `directorPath(id)`; header (`teamHeader`), `SaveStateChip`, Undo, tab bar from `teamTabs`, `CancelledBanner`, `DirectorEventProvider` around a `Slot`.
- `app/director/team/[id]/index.tsx`: redirects to `teams`. `teams.tsx`, `money.tsx`, `settings.tsx`: the three tabs. Settings carries the web's "This event" section (it may come from a `components/director/team/*.tsx` part).
- `app/director/team/new.tsx`: the create form, `createTeam` with `secureRandom` and `newKey` from `@runout/domain/random`, then `router.replace(made.path)`.

## Decisions taken here (small, decided and documented)

- No results export for team events, and no reason line on screen: the web shows none. There are no team results to export (open question 1). The slice allowed "hidden with a reason"; the reason is here.
- The director link is shared through the share sheet as text (no clipboard package in the lockfile, as DMS6 found), with a note that anyone with it can run the event. "Share director link" replaces the web's "Copy director link".
- `TEAM_NO_ROOM` is the web's create line without "or leave private browsing", which means nothing on a phone: "This phone could not save the event. Free up storage, then try again." The test only checks it is set and shown.
- The team id comes from `rng` (the app passes `secureRandom`); the web passes nothing (Math.random). Same rule, a better random source, no change to the data.
- Money is recorded only, as the web (slice F-10): deposits and balances are taps that record what was taken at the hall. Nothing is charged or paid out.

## Open questions (not guessed, no test written)

1. **Team match play (Major, pool formats).** The slice says "teams, matches, results" and "start, enter results", but neither the web nor the domain has team matches: `teams.ts` says match play for team formats "will build on these types", and the web team director is registration, money and settings only. Building a draw, matches or scoring for team events is new engine work and a format decision for Sunny (slice F-7). DMS7 ports registration only.
2. **Team sign-ups from the shared link (A2).** Needs `agent/team-signup` (158556b, Dec 13, migration 0009_team_signups.sql, now to be renumbered) merged on dev. Today the domain refuses sign-ups for team events (`TEAM_SIGNUP_REFUSAL`). Once it lands, A2 becomes a small follow-up slice with its own tests.
3. **DMS2 and DMS3 aren't on this base.** The slice lists them as dependencies. DMS7 needs neither to run (it builds its own two links in its own file), but if DMS2's `components/director/share/links.ts` lands first, the Builder should build `teamLinks` on it rather than keep two link builders. The Reviewer checks.
4. **DMS6's open question 5 applies here too:** another device deletes the team event; the phone keeps its copy until removed.

## Covered elsewhere

- The save path, undo across devices, polling and the key rules: DMS1 (its tests, and dms1-secrets scans the new team files).
- Cancel banner, remove and delete mechanics: DMS6.
- The public team page players see (`team-public.tsx`): a player slice, not director mode.

## Needs a QA walk (can't be checked in Node)

1. Create a team event on the phone, add three teams with Nothing / Deposit / Full: the web team director link opens it with the same cards, statuses and money.
2. Paste a real `/team/<id>#k=` director link from runout-dev: the team screens open (Teams tab), not the lives tabs. Open a lives event the same way: the lives tabs.
3. Airplane mode, take a balance, kill the app, reopen online: chip goes Saved offline, then Saved; one save in the server log; the web shows the payment once.
4. On the laptop and the phone at once: a payment on the laptop shows on the phone within one poll; Undo on the phone takes it back.
5. Cancel with a reason: the banner shows on all three tabs; the public page on runout-dev says cancelled with the reason; Add a team is hidden; Reopen brings it back.
6. Delete with the wrong name typed (button disabled), then the right one: the public page shows the event was deleted, and it leaves Events I run on this phone.
7. Share sign-up page and Share director link open the share sheet with the right link; the sign-up page shows no captain, contact, note, payment or budget.
8. Forms, cards and money lines readable on a 375 pt screen and announced by the screen reader; SL boxes take one digit.
