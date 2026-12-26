# QA walk-through

Production build (`next build` + `next start`) on the stand-in database, made-up data only. Commit `46abc3756c5cb5d601c88e66e0c969ff1ab2d655`. [Run](https://github.com/sxnmit/runout/actions/runs/52013280854); the pictures are in its `qa-walkthrough` artifact and on the screenshots branch: [pr-411/qa/46abc37](https://github.com/sxnmit/runout/tree/screenshots/pr-411/qa/46abc37).

| Journey | Size | Result | Steps | Page errors | Console errors | Accessibility findings |
|---|---|---|---|---|---|---|
| Director creates and runs an event | phone 390x844 | passed | 9 | 0 | 1 | 0 |
| Director creates and runs an event | desktop 1440x900 | passed | 9 | 0 | 1 | 0 |
| Player sign-up through the shared link | phone 390x844 | passed | 18 | 0 | 8 | 2 |
| Player sign-up through the shared link | desktop 1440x900 | passed | 18 | 0 | 8 | 2 |
| Live view (public) | phone 390x844 | passed | 3 | 0 | 1 | 0 |
| Live view (public) | desktop 1440x900 | passed | 3 | 0 | 1 | 0 |
| Bar TV board | desktop 1440x900 | passed | 2 | 0 | 1 | 0 |
| Bar TV board | tv 1920x1080 | passed | 2 | 0 | 1 | 0 |

## Accessibility (axe, WCAG 2.1 A and AA)

Reported for UI QA to judge; they don't fail the run.

| Rule | Impact | What it checks | Steps |
|---|---|---|---|
| `label-content-name-mismatch` | serious | Elements must have their visible text as part of their accessible name | player-signup phone #15, player-signup phone #16, player-signup desktop #15, player-signup desktop #16 |

## Director creates and runs an event, phone (390x844): passed, 7s

1. Home: new event (director, `/`): `shots/director-runs-event.phone.01-home-new-event.png`
2. New event: Players tab, empty (director, `/t/sjuz62ss`): `shots/director-runs-event.phone.02-new-event-players-tab-empty.png`. console: director: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
3. Players: error when the rating is missing (director, `/t/sjuz62ss`): `shots/director-runs-event.phone.03-players-error-when-the-rating-is-missing.png`
4. Players: four added, one not paid (director, `/t/sjuz62ss`): `shots/director-runs-event.phone.04-players-four-added-one-not-paid.png`
5. Round 1 draw (director, `/t/sjuz62ss`): `shots/director-runs-event.phone.05-round-1-draw.png`
6. Round 1: two tables in play (director, `/t/sjuz62ss`): `shots/director-runs-event.phone.06-round-1-two-tables-in-play.png`
7. Confirm the winner (director, `/t/sjuz62ss`): `shots/director-runs-event.phone.07-confirm-the-winner.png`
8. Final result (director, `/t/sjuz62ss`): `shots/director-runs-event.phone.08-final-result.png`
9. Payouts (director, `/t/sjuz62ss`): `shots/director-runs-event.phone.09-payouts.png`

## Director creates and runs an event, desktop (1440x900): passed, 6s

1. Home: new event (director, `/`): `shots/director-runs-event.desktop.01-home-new-event.png`
2. New event: Players tab, empty (director, `/t/nzrd8wm2`): `shots/director-runs-event.desktop.02-new-event-players-tab-empty.png`. console: director: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
3. Players: error when the rating is missing (director, `/t/nzrd8wm2`): `shots/director-runs-event.desktop.03-players-error-when-the-rating-is-missing.png`
4. Players: four added, one not paid (director, `/t/nzrd8wm2`): `shots/director-runs-event.desktop.04-players-four-added-one-not-paid.png`
5. Round 1 draw (director, `/t/nzrd8wm2`): `shots/director-runs-event.desktop.05-round-1-draw.png`
6. Round 1: two tables in play (director, `/t/nzrd8wm2`): `shots/director-runs-event.desktop.06-round-1-two-tables-in-play.png`
7. Confirm the winner (director, `/t/nzrd8wm2`): `shots/director-runs-event.desktop.07-confirm-the-winner.png`
8. Final result (director, `/t/nzrd8wm2`): `shots/director-runs-event.desktop.08-final-result.png`
9. Payouts (director, `/t/nzrd8wm2`): `shots/director-runs-event.desktop.09-payouts.png`

## Player sign-up through the shared link, phone (390x844): passed, 13s

> A player cancelling their own spot with the private link is pictured in the screens spec; the director removing a sign-up is the cancel path covered here.

1. Director: Sign-ups tab, closed (director, `/t/q8ex4rwe`): `shots/player-signup.phone.01-director-sign-ups-tab-closed.png`. console: director: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
2. Player: link before sign-ups open (player 1, `/join/q8ex4rwe`): `shots/player-signup.phone.02-player-link-before-sign-ups-open.png`. console: player 1: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
3. Director: sign-ups open, one spot (director, `/t/q8ex4rwe`): `shots/player-signup.phone.03-director-sign-ups-open-one-spot.png`
4. Player: register page (player 1, `/join/q8ex4rwe`): `shots/player-signup.phone.04-player-register-page.png`. console: player 1: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
5. Player: form error (player 1, `/join/q8ex4rwe`): `shots/player-signup.phone.05-player-form-error.png`
6. Player: form filled in (player 1, `/join/q8ex4rwe`): `shots/player-signup.phone.06-player-form-filled-in.png`. console: player 1: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
7. Player: signed up (player 1, `/join/q8ex4rwe`): `shots/player-signup.phone.07-player-signed-up.png`
8. Second player: waiting list (player 2, `/join/q8ex4rwe`): `shots/player-signup.phone.08-second-player-waiting-list.png`. console: player 2: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
9. Director: one confirmed, one waiting (director, `/t/q8ex4rwe`): `shots/player-signup.phone.09-director-one-confirmed-one-waiting.png`
10. Director: a sign-up removed, the waiting list moves up (director, `/t/q8ex4rwe`): `shots/player-signup.phone.10-director-a-sign-up-removed-the-waiting-list-moves-.png`
11. Director: a removed sign-up restored to the waiting list (director, `/t/q8ex4rwe`): `shots/player-signup.phone.11-director-a-removed-sign-up-restored-to-the-waiting.png`
12. Director: sign-up added to the player list (director, `/t/q8ex4rwe`): `shots/player-signup.phone.12-director-sign-up-added-to-the-player-list.png`
13. Player: sign-ups closed, her own sign-up still shown (player 1, `/join/q8ex4rwe`): `shots/player-signup.phone.13-player-sign-ups-closed-her-own-sign-up-still-shown.png`. console: player 1: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
14. Player: sign-ups closed (player 3, `/join/q8ex4rwe`): `shots/player-signup.phone.14-player-sign-ups-closed.png`. console: player 3: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
15. Second player: My sign-ups, moved up from the waiting list (player 2, `/me`): `shots/player-signup.phone.15-second-player-my-sign-ups-moved-up-from-the-waitin.png`. axe: `label-content-name-mismatch` (serious, 1)
16. Player: My sign-ups after the host took the spot back (player 1, `/me`): `shots/player-signup.phone.16-player-my-sign-ups-after-the-host-took-the-spot-ba.png`. axe: `label-content-name-mismatch` (serious, 1). console: player 1: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
17. Player: removing an event from this device asks first (player 1, `/me`): `shots/player-signup.phone.17-player-removing-an-event-from-this-device-asks-fir.png`
18. Player: My sign-ups, empty (player 1, `/me`): `shots/player-signup.phone.18-player-my-sign-ups-empty.png`

## Player sign-up through the shared link, desktop (1440x900): passed, 12s

> A player cancelling their own spot with the private link is pictured in the screens spec; the director removing a sign-up is the cancel path covered here.

1. Director: Sign-ups tab, closed (director, `/t/b3t367ar`): `shots/player-signup.desktop.01-director-sign-ups-tab-closed.png`. console: director: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
2. Player: link before sign-ups open (player 1, `/join/b3t367ar`): `shots/player-signup.desktop.02-player-link-before-sign-ups-open.png`. console: player 1: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
3. Director: sign-ups open, one spot (director, `/t/b3t367ar`): `shots/player-signup.desktop.03-director-sign-ups-open-one-spot.png`
4. Player: register page (player 1, `/join/b3t367ar`): `shots/player-signup.desktop.04-player-register-page.png`. console: player 1: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
5. Player: form error (player 1, `/join/b3t367ar`): `shots/player-signup.desktop.05-player-form-error.png`
6. Player: form filled in (player 1, `/join/b3t367ar`): `shots/player-signup.desktop.06-player-form-filled-in.png`. console: player 1: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
7. Player: signed up (player 1, `/join/b3t367ar`): `shots/player-signup.desktop.07-player-signed-up.png`
8. Second player: waiting list (player 2, `/join/b3t367ar`): `shots/player-signup.desktop.08-second-player-waiting-list.png`. console: player 2: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
9. Director: one confirmed, one waiting (director, `/t/b3t367ar`): `shots/player-signup.desktop.09-director-one-confirmed-one-waiting.png`
10. Director: a sign-up removed, the waiting list moves up (director, `/t/b3t367ar`): `shots/player-signup.desktop.10-director-a-sign-up-removed-the-waiting-list-moves-.png`
11. Director: a removed sign-up restored to the waiting list (director, `/t/b3t367ar`): `shots/player-signup.desktop.11-director-a-removed-sign-up-restored-to-the-waiting.png`
12. Director: sign-up added to the player list (director, `/t/b3t367ar`): `shots/player-signup.desktop.12-director-sign-up-added-to-the-player-list.png`
13. Player: sign-ups closed, her own sign-up still shown (player 1, `/join/b3t367ar`): `shots/player-signup.desktop.13-player-sign-ups-closed-her-own-sign-up-still-shown.png`. console: player 1: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
14. Player: sign-ups closed (player 3, `/join/b3t367ar`): `shots/player-signup.desktop.14-player-sign-ups-closed.png`. console: player 3: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
15. Second player: My sign-ups, moved up from the waiting list (player 2, `/me`): `shots/player-signup.desktop.15-second-player-my-sign-ups-moved-up-from-the-waitin.png`. axe: `label-content-name-mismatch` (serious, 1)
16. Player: My sign-ups after the host took the spot back (player 1, `/me`): `shots/player-signup.desktop.16-player-my-sign-ups-after-the-host-took-the-spot-ba.png`. axe: `label-content-name-mismatch` (serious, 1). console: player 1: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
17. Player: removing an event from this device asks first (player 1, `/me`): `shots/player-signup.desktop.17-player-removing-an-event-from-this-device-asks-fir.png`
18. Player: My sign-ups, empty (player 1, `/me`): `shots/player-signup.desktop.18-player-my-sign-ups-empty.png`

## Live view (public), phone (390x844): passed, 23s

1. Live view: round in play (viewer, `/live/ck5cvy32`): `shots/live-view.phone.01-live-view-round-in-play.png`. console: director: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
2. Live view: after a result (viewer, `/live/ck5cvy32`): `shots/live-view.phone.02-live-view-after-a-result.png`
3. Live view: final result (viewer, `/live/ck5cvy32`): `shots/live-view.phone.03-live-view-final-result.png`

5 console errors came from the stand-in database address and are left out above.

## Live view (public), desktop (1440x900): passed, 23s

1. Live view: round in play (viewer, `/live/s86eurwy`): `shots/live-view.desktop.01-live-view-round-in-play.png`. console: director: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
2. Live view: after a result (viewer, `/live/s86eurwy`): `shots/live-view.desktop.02-live-view-after-a-result.png`
3. Live view: final result (viewer, `/live/s86eurwy`): `shots/live-view.desktop.03-live-view-final-result.png`

5 console errors came from the stand-in database address and are left out above.

## Bar TV board, desktop (1440x900): passed, 29s

1. Board: round in play (tv, `/live/79adkuv9/board`): `shots/board.desktop.01-board-round-in-play.png`. console: director: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
2. Board: after a result (tv, `/live/79adkuv9/board`): `shots/board.desktop.02-board-after-a-result.png`

5 console errors came from the stand-in database address and are left out above.

## Bar TV board, tv (1920x1080): passed, 30s

1. Board: round in play (tv, `/live/tmwj9fc7/board`): `shots/board.tv.01-board-round-in-play.png`. console: director: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
2. Board: after a result (tv, `/live/tmwj9fc7/board`): `shots/board.tv.02-board-after-a-result.png`

5 console errors came from the stand-in database address and are left out above.
