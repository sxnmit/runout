# DMS1 contract: director core (keep, save and open events)

Test-first slice. Written by the Team C Tester, 2026-12-23, from /tmp/team/phone-slices.md v2 ("Director mode build slices" > DMS1), on `agent/mobile-foundation` 5c41bac, server routes as on `origin/dev` 5d7edf0.

This commit has the acceptance lines, the interfaces and failing tests, with stubs that only throw "DMS1: ... is not built yet". No implementation. The Builder fills the stubs until every test below passes, without changing a test's meaning (a test that is wrong goes back to the Tester with the reason).

## Acceptance lines and the tests that cover them

| # | Line | Tests |
| --- | --- | --- |
| A1 | A change made offline shows "Saved offline", survives killing the app, and saves on its own when the connection returns, with no double save (the server sees one Idempotency-Key). Unsent saves go on open. | dms1-sync: offline then restart; one save at a time; Saving then Saved; use-legacy; flushAll order and stop. dms1-store: kept across a new store. dms1-event: open sends unsent. domain director-save-state: retry steps, afterSaved. |
| A2 | A save whose reply is lost is retried with the same key and answered once; the phone ends in "Saved". A change made after a lost reply never reads as another device's change. | dms1-sync: lost reply; change after a lost reply. domain: markSending, fitsUnanswered. |
| A3 | A refused save (wrong key, invalid, deleted, stale) stops retrying and shows the server's own message; nothing is silently dropped. | dms1-sync: wrong key, invalid, deleted, stale. dms1-event: deleted refuses apply. domain: stepFor, refusalNote, labels. |
| A4 | Two devices: a laptop change shows on the phone within one poll; Undo on the phone takes back the last change from either device. | dms1-sync: one poll; offline poll; poll sends unsent. dms1-event: undo across devices. domain director-adopt. |
| A5 | Pasting or opening a director link adds the event to this phone; a wrong key says "That is not the director key for this event." and keeps nothing. | dms1-open-link: all `directorLink` and `openDirectorLink` tests. |
| A6 | Remove from this device clears the copy and the key from the phone and says the event stays online. | dms1-open-link: remove. dms1-store: remove. |
| A7 | Web director tests still pass after the moves. | domain director-moves (web files import the moved rules); the web's own adopt and director-refusal tests and e2e stay green. |
| K | The director key is a credential: only in SecureStore, only in the Authorization header, never in logs, URLs, routes, Sentry or plain storage. | dms1-secrets (all), dms1-store credentials test, dms1-open-link route test. |
| W | Screens are wired to the tested modules (source checks; the look is the QA walk). | dms1-screens. |

Count at this commit: 66 new tests (48 in apps/mobile, 18 in packages/domain). Two pass on the stubs (appPath already refuses director links; no director file logs yet) and stay as guards; 64 fail. The behaviour tests were checked against a throwaway reference build (not committed): all of them passed there, so a failure means missing code, not a wrong test.

## Interfaces the Builder implements

All logic modules are plain `.ts` with no React Native import, so Node runs them (`node --test`). Only `use-director-event.ts`, `device.ts` and the `.tsx` files touch React or Expo.

### packages/domain/src/director (exports `@runout/domain/director/{save-state,adopt,refusal}`)

`save-state.ts` (types and rules; pure, lint's domain rules apply):
- Types `Stored`, `Saved<T>` (web's fields plus `unanswered`), `Unanswered<T>`, `SaveAnswer` (same shape as `ServerSave` in @runout/api/client; a test checks they stay assignable), `SaveStatus` = `saved | saving | offline | refused | stale | deleted`, `SaveState` = `{ status, message: string | null }`, `SaveStep`.
- Constants `UNDO_DEPTH` (40), `KEPT`, `CONFLICT` (the web's words), `DELETED_NOTE`.
- `saveStateLabel(status)`: Saved / Saving / Saved offline / Not saved (refused and deleted), and "Saved" for stale (the phone holds the server's copy; CONFLICT says the change was not applied).
- `refusalNote(code, message)`: the server's words, then KEPT, then the next step (wrong-key and no-key: "Run this event from the phone that created it."; too-large: "Undo your last change and it will save again."; save-id-reused: nothing more; anything else: a phone next step, never "reload the page").
- `stepFor(answer)`: saved to done, error and use-legacy to retry (the phone has no old save path), refused to stop with refusalNote, stale to adopt, deleted to gone. Use an exhaustive switch (domain lint requires it).
- `nextChange(held, next, saveId, { undoable })`, `undoChange(held, saveId)`, `markSending(copy, newSaveId)`, `fitsUnanswered(earlier, copy)`, `afterSaved(now, sending, rev)` as the tests describe. `nextChange` keeps `unanswered` as it is; `afterSaved` clears it.

`adopt.ts`: `sameState`, `adopt`, moved from apps/events/lib/adopt.ts unchanged in behaviour. `refusal.ts`: `NOT_DIRECTOR`, `refusal`, moved from apps/events/lib/director-refusal.ts. After the moves the web files import from these paths and keep no copy (A7); the web's own tests for them may move to packages/domain/tests.

### apps/mobile/lib/director

- `store.ts`: `CopyStore` (getItem, setItem, removeItem), `DirectorRow` (id, name, date, updatedAt, kind, status, unsent; never the key), `keyName(id)` = `runout_director-key.<id>`, `copyName(id)`, `INDEX_NAME`, `createDirectorStore({ copies, keys }): DirectorStore` with `list`, `load`, `save` (undo cut to UNDO_DEPTH, retried with no undo when the store refuses, false when it can't store the copy, TypeError on a bad id), `remove`. The key goes to `keys` only; the copy written to `copies` has no `key` field.
- `server.ts`: `DirectorServer` (`save`, `load`, `rev`) and `createDirectorServer({ origin, fetch?, timeoutMs? })` over `saveEventOnServer`, `loadEventFromServer`, `revFromServer` from @runout/api/client. `origin` comes from `apiBaseFromEnv()` (lib/api.ts) in the app. Null origin: every call answers `{ status: "error" }` and sends nothing.
- `sync.ts`: `REV_POLL_MS` (5000, the web director's follow time), `createDirectorSync({ store, server, newSaveId }): DirectorSync` with `state`, `subscribe`, `send`, `flushAll`, `check`. One save at a time per event. `send` keeps going while the copy is still unsent (a resent earlier save, then the newer change), and stops on retry, stop, gone or adopt. A refused save id is not sent again until a change gives a new one (kept in memory, as decision 0018: a restart tries it once more). On stale it loads the server copy and adopts it, state `stale` with CONFLICT: no automatic replay of the dropped change (see decisions). `check` reads `/rev`; with nothing unsent and the server ahead, it loads and adopts; with something unsent it sends instead.
- `event-core.ts`: `createEventController({ id, store, sync, newSaveId })` with `open`, `current`, `apply(fn, { undoable })`, `undo`, `canUndo`, `refresh`; `ApplyResult` = `{ ok: true } | { ok: false, message }` (an engine throw gives its own message; same object returned = no change, nothing sent; deleted event refuses with DELETED_NOTE).
- `events-here.ts`: `openDirectorLink({ store, server }, text)`, `removeFromDevice({ store }, id)`, `directorPath(id)`, `NOT_A_DIRECTOR_LINK`, `NOTHING_TO_RUN`, `REMOVED_NOTE`. Opening checks the key with `server.load` before storing anything; the server's refusal words are shown as they are; no answer keeps nothing and says to check the connection; an event already here with the same key keeps its own copy.
- `tabs.ts`: `DIRECTOR_TABS` = players / Players, signups / Sign-ups, round / Round, payouts / Payouts.
- `use-director-event.ts`: `useDirectorEvent<T>(id): DirectorEvent<T>` (saved, status loading/ready/missing, save state, apply, undo, canUndo). Wraps createEventController on the device store and sync; polls `sync.check` every REV_POLL_MS only while the screen is open and AppState is active; calls `sync.flushAll()` when the app comes to the foreground.
- `device.ts` (new, not stubbed: nothing in Node can load it): the app's one `DirectorStore` and `DirectorSync`. Keys: `deviceStore()` from lib/device-store.ts (expo-secure-store on the phone; the web build keeps them in browser storage, as the web app does). Copies: expo-file-system on the phone (add `expo-file-system` to apps/mobile/package.json; it is already in the lockfile through expo), browser storage on web. This is the only director file allowed to name expo-secure-store, deviceStore or browser storage (dms1-secrets checks).

### apps/mobile/lib/links.ts

`directorLink(input)`: `{ eventId, key, kind }` for `https://LINK_HOST/t/<id>#k=<key>`, `/team/<id>#k=<key>` and the same under `runout://`; null for other hosts, http, a key in the query string, a key under 16 or over 200 characters, an id that isn't an event id, and other paths. `appPath` stays null for these links (existing test), so the key never becomes a route.

### Components and screens

- `components/director/save-state.tsx`: `SaveStateChip({ state }: { state: SaveState })`, label from `saveStateLabel`, `state.message` under it when set, with `accessibilityLiveRegion="polite"` / `role="status"`.
- `components/director/event-row.tsx`: `EventRow({ row, save, onOpen, onRemove })`: name, date, status, save-state dot; remove asks first.
- `app/director/index.tsx`: Events I run on this phone (store.list), "Open a director link" paste field (openDirectorLink, then `router.push(directorPath(id))`), remove (removeFromDevice, then show REMOVED_NOTE).
- `app/director/[id]/_layout.tsx`: header with SaveStateChip and Undo, tab bar from DIRECTOR_TABS, useDirectorEvent. Tab files `players.tsx`, `signups.tsx`, `round.tsx`, `payouts.tsx` stay stubs for DMS3 to DMS5.
- `app/(tabs)/me.tsx`: one "Run an event" row linking to `/director`.
- Team events (`kind: "team"`) are stored and listed; their screens are DMS7. Until then a team event opens to a plain "Team events open in a browser for now" line.

## Credentials rules the tests enforce

- Key stored only under `keyName(id)` in the key store; never in the copy store, the list, the open result, a route path, a request URL or body, the console, or Sentry (no Sentry calls in director code at all).
- Requests carry it only as `Authorization: Bearer <key>`; `/rev` sends no key. Idempotency-Key is the change's save id.
- The fake server in tests/dms1-fakes.ts decides saves with the real `decideSave` rule, so replays, stale saves and reused ids answer as the route does.

## Decisions taken here (small, decided and documented)

- No automatic replay on a stale save: the phone adopts the other device's copy and shows CONFLICT, as the web does. Replaying a change like "add a life" on top of another device's copy could apply it twice. The slice text allowed either.
- Universal links are not claimed for `/t/` and `/team/` in DMS1 (medium, assumed): a director link is pasted into the app. Claiming them would put the key in the app's deep-link URL and navigation state. If Sunny wants tap-to-open director links, that is a follow-up with its own key-handling test.
- use-legacy counts as offline on the phone: it has no old save path (no Supabase client in the app).

## Needs a QA walk (can't be checked in Node)

1. A1 on a device or the Expo web export: airplane mode, change, kill the app, reopen online; chip goes Saved offline, then Saved; one save in the server log.
2. A4 with the laptop web director and the phone on the same event: change on the laptop shows within about 5 s; Undo on the phone takes it back.
3. A5 paste a real director link from runout-dev; a wrong key shows the server's line and adds nothing.
4. A6 remove shows "stays online" and the web director link still works.
5. Save-state chip, refusal line and CONFLICT line readable on a 375 pt screen and announced by the screen reader.
6. A7 the web director e2e (Playwright on a preview) after the moves.
