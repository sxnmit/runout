# QA walk-through

Production build (`next build` + `next start`) on the stand-in database, made-up data only. Commit `a14effbac839e55d4ad7343c0fcd5ad9539bed32`. [Run](https://github.com/sxnmit/runout/actions/runs/49310330940); the pictures are in its `qa-walkthrough` artifact and on the screenshots branch: [pr-216/qa/a14effb](https://github.com/sxnmit/runout/tree/screenshots/pr-216/qa/a14effb).

| Journey | Size | Result | Steps | Page errors | Console errors | Accessibility findings |
|---|---|---|---|---|---|---|
| Director creates and runs an event | phone 390x844 | passed | 9 | 0 | 1 | 0 |
| Director creates and runs an event | desktop 1440x900 | passed | 9 | 0 | 1 | 0 |
| Player sign-up through the shared link | phone 390x844 | passed | 12 | 0 | 1 | 0 |
| Player sign-up through the shared link | desktop 1440x900 | passed | 12 | 0 | 1 | 0 |
| Live view (public) | phone 390x844 | passed | 3 | 0 | 1 | 0 |
| Live view (public) | desktop 1440x900 | passed | 3 | 0 | 1 | 0 |
| Bar TV board | desktop 1440x900 | passed | 2 | 0 | 1 | 0 |
| Bar TV board | tv 1920x1080 | passed | 2 | 0 | 1 | 0 |

## Accessibility (axe, WCAG 2.1 A and AA)

No findings.

## Director creates and runs an event, phone (390x844): passed, 6s

1. Home: new event (director, `/`): `shots/director-runs-event.phone.01-home-new-event.png`
2. New event: Players tab, empty (director, `/t/wz9zk54r`): `shots/director-runs-event.phone.02-new-event-players-tab-empty.png`. console: director: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
3. Players: error when the rating is missing (director, `/t/wz9zk54r`): `shots/director-runs-event.phone.03-players-error-when-the-rating-is-missing.png`
4. Players: four added, one not paid (director, `/t/wz9zk54r`): `shots/director-runs-event.phone.04-players-four-added-one-not-paid.png`
5. Round 1 draw (director, `/t/wz9zk54r`): `shots/director-runs-event.phone.05-round-1-draw.png`
6. Round 1: two tables in play (director, `/t/wz9zk54r`): `shots/director-runs-event.phone.06-round-1-two-tables-in-play.png`
7. Confirm the winner (director, `/t/wz9zk54r`): `shots/director-runs-event.phone.07-confirm-the-winner.png`
8. Final result (director, `/t/wz9zk54r`): `shots/director-runs-event.phone.08-final-result.png`
9. Payouts (director, `/t/wz9zk54r`): `shots/director-runs-event.phone.09-payouts.png`

## Director creates and runs an event, desktop (1440x900): passed, 6s

1. Home: new event (director, `/`): `shots/director-runs-event.desktop.01-home-new-event.png`
2. New event: Players tab, empty (director, `/t/62xges9s`): `shots/director-runs-event.desktop.02-new-event-players-tab-empty.png`. console: director: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
3. Players: error when the rating is missing (director, `/t/62xges9s`): `shots/director-runs-event.desktop.03-players-error-when-the-rating-is-missing.png`
4. Players: four added, one not paid (director, `/t/62xges9s`): `shots/director-runs-event.desktop.04-players-four-added-one-not-paid.png`
5. Round 1 draw (director, `/t/62xges9s`): `shots/director-runs-event.desktop.05-round-1-draw.png`
6. Round 1: two tables in play (director, `/t/62xges9s`): `shots/director-runs-event.desktop.06-round-1-two-tables-in-play.png`
7. Confirm the winner (director, `/t/62xges9s`): `shots/director-runs-event.desktop.07-confirm-the-winner.png`
8. Final result (director, `/t/62xges9s`): `shots/director-runs-event.desktop.08-final-result.png`
9. Payouts (director, `/t/62xges9s`): `shots/director-runs-event.desktop.09-payouts.png`

## Player sign-up through the shared link, phone (390x844): passed, 9s

> Players can't cancel their own sign-up in the app today; the director removing a sign-up is the cancel path covered here.

1. Director: Sign-ups tab, closed (director, `/t/2v72dn85`): `shots/player-signup.phone.01-director-sign-ups-tab-closed.png`. console: director: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
2. Player: link before sign-ups open (player 1, `/join/2v72dn85`): `shots/player-signup.phone.02-player-link-before-sign-ups-open.png`
3. Director: sign-ups open, one spot (director, `/t/2v72dn85`): `shots/player-signup.phone.03-director-sign-ups-open-one-spot.png`
4. Player: register page (player 1, `/join/2v72dn85`): `shots/player-signup.phone.04-player-register-page.png`
5. Player: form error (player 1, `/join/2v72dn85`): `shots/player-signup.phone.05-player-form-error.png`
6. Player: form filled in (player 1, `/join/2v72dn85`): `shots/player-signup.phone.06-player-form-filled-in.png`
7. Player: signed up (player 1, `/join/2v72dn85`): `shots/player-signup.phone.07-player-signed-up.png`
8. Second player: waiting list (player 2, `/join/2v72dn85`): `shots/player-signup.phone.08-second-player-waiting-list.png`
9. Director: one confirmed, one waiting (director, `/t/2v72dn85`): `shots/player-signup.phone.09-director-one-confirmed-one-waiting.png`
10. Director: a sign-up removed, the waiting list moves up (director, `/t/2v72dn85`): `shots/player-signup.phone.10-director-a-sign-up-removed-the-waiting-list-moves-.png`
11. Director: sign-up added to the player list (director, `/t/2v72dn85`): `shots/player-signup.phone.11-director-sign-up-added-to-the-player-list.png`
12. Player: sign-ups closed (player 1, `/join/2v72dn85`): `shots/player-signup.phone.12-player-sign-ups-closed.png`

## Player sign-up through the shared link, desktop (1440x900): passed, 10s

> Players can't cancel their own sign-up in the app today; the director removing a sign-up is the cancel path covered here.

1. Director: Sign-ups tab, closed (director, `/t/4wweqdem`): `shots/player-signup.desktop.01-director-sign-ups-tab-closed.png`. console: director: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
2. Player: link before sign-ups open (player 1, `/join/4wweqdem`): `shots/player-signup.desktop.02-player-link-before-sign-ups-open.png`
3. Director: sign-ups open, one spot (director, `/t/4wweqdem`): `shots/player-signup.desktop.03-director-sign-ups-open-one-spot.png`
4. Player: register page (player 1, `/join/4wweqdem`): `shots/player-signup.desktop.04-player-register-page.png`
5. Player: form error (player 1, `/join/4wweqdem`): `shots/player-signup.desktop.05-player-form-error.png`
6. Player: form filled in (player 1, `/join/4wweqdem`): `shots/player-signup.desktop.06-player-form-filled-in.png`
7. Player: signed up (player 1, `/join/4wweqdem`): `shots/player-signup.desktop.07-player-signed-up.png`
8. Second player: waiting list (player 2, `/join/4wweqdem`): `shots/player-signup.desktop.08-second-player-waiting-list.png`
9. Director: one confirmed, one waiting (director, `/t/4wweqdem`): `shots/player-signup.desktop.09-director-one-confirmed-one-waiting.png`
10. Director: a sign-up removed, the waiting list moves up (director, `/t/4wweqdem`): `shots/player-signup.desktop.10-director-a-sign-up-removed-the-waiting-list-moves-.png`
11. Director: sign-up added to the player list (director, `/t/4wweqdem`): `shots/player-signup.desktop.11-director-sign-up-added-to-the-player-list.png`
12. Player: sign-ups closed (player 1, `/join/4wweqdem`): `shots/player-signup.desktop.12-player-sign-ups-closed.png`

## Live view (public), phone (390x844): passed, 23s

1. Live view: round in play (viewer, `/live/m3pmvh9d`): `shots/live-view.phone.01-live-view-round-in-play.png`. console: director: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
2. Live view: after a result (viewer, `/live/m3pmvh9d`): `shots/live-view.phone.02-live-view-after-a-result.png`
3. Live view: final result (viewer, `/live/m3pmvh9d`): `shots/live-view.phone.03-live-view-final-result.png`

5 console errors came from the stand-in database address and are left out above.

## Live view (public), desktop (1440x900): passed, 23s

1. Live view: round in play (viewer, `/live/q5tjss6d`): `shots/live-view.desktop.01-live-view-round-in-play.png`. console: director: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
2. Live view: after a result (viewer, `/live/q5tjss6d`): `shots/live-view.desktop.02-live-view-after-a-result.png`
3. Live view: final result (viewer, `/live/q5tjss6d`): `shots/live-view.desktop.03-live-view-final-result.png`

5 console errors came from the stand-in database address and are left out above.

## Bar TV board, desktop (1440x900): passed, 30s

1. Board: round in play (tv, `/live/5rhvm7a4/board`): `shots/board.desktop.01-board-round-in-play.png`. console: director: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
2. Board: after a result (tv, `/live/5rhvm7a4/board`): `shots/board.desktop.02-board-after-a-result.png`

5 console errors came from the stand-in database address and are left out above.

## Bar TV board, tv (1920x1080): passed, 30s

1. Board: round in play (tv, `/live/ct99r5f8/board`): `shots/board.tv.01-board-round-in-play.png`. console: director: Failed to load resource: the server responded with a status of 503 (Service Unavailable)
2. Board: after a result (tv, `/live/ct99r5f8/board`): `shots/board.tv.02-board-after-a-result.png`

5 console errors came from the stand-in database address and are left out above.
