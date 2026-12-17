# 0022: "Now calling" on the TV board: what counts as a call, how long it shows, sound

- **id:** 0022
- **date:** 2026-12-16
- **role:** Engineer
- **type:** decision
- **size:** small
- **status:** proposed

## Context

Issue #254 puts a large "Now calling" banner over the TV board when a match gets a table (journey J5 in the PM's Dec 16 plan). The issue sets the main rules: 45 seconds in the banner, several calls together lowest table first, "and 2 more" past three, a "just called" mark for a few minutes, sound only with `?sound=on`, and no replay of old calls after the wifi comes back. The event stores where each match is but not when it got there, so a few choices came with building it.

## Decision

- **What counts as a call:** a match on a table in this copy of the event that wasn't on that same table in the copy the board saw just before. The first copy after the board opens or reloads is never a call. Only a running event calls; a finished event calls nothing and shows no banner or marks. This is the same rule #263 uses for one followed player (`calledTo`), applied to every table.
- **No replay after a gap:** two checks. A copy whose last change (`updatedAt`) is more than 45 seconds old by the board's clock came in late, so it only becomes the new starting point. And when one copy brings more than one result (the board missed copies, or the director's phone sent several saves at once), only the latest change calls: the whole new draw if the round just turned over and none of its results are in, or else the one match called last (tables fill in queue order).
- **Several calls:** shown together, not queued. Each call keeps its own 45 seconds from when the board saw it, so a call that lands while the banner is up joins it. A call leaves early if its match finishes or leaves that table (a result, an undo).
- **Just called mark:** 3 minutes. A thick ring drawn inside the tile, plus the words "Just called" for screen readers. No visible word, because the tiles in a full hall are too small for one at a readable size.
- **During a draw:** the banner is hidden while the board deals the cards, and shows for whatever is left of its 45 seconds once the tables appear.
- **Screen readers:** the banner sits in a `role="status"` polite live region that is always in the page, so each new call is read out once.
- **Motion:** a 400 ms slide in as a call lands, only when the device doesn't ask for reduced motion. Nothing loops.
- **Sound:** a two-note chime made in the browser with the Web Audio API, so there is no sound file to ship or load. With `?sound=on` the board shows one "Turn on sound" button (browsers play nothing until someone taps); tapping it plays the chime once and leaves a quiet "Sound on" in the footer. Each copy that brings new calls chimes once.
- **Size:** names sized from the screen, shrinking as calls are added, never under 32 px on a 1920 x 1080 screen, and wrapping rather than being cut, so long names show in full at 1280 x 720 and up. Styling is plain and lives in `apps/events/components/now-calling.css`, so the TV board's restyle (design slice 7, #246) can take it over.

## Alternatives

- A queue showing one call at a time: with several tables freed by one draw, the last players would wait minutes to see their table.
- Timing calls by the event's `updatedAt` instead of when the board saw them: a TV whose clock is a little off would cut banners short or keep them too long.
- A sound file in `public/`: a binary asset to review and license for two notes the browser can make itself.

## Consequences

- The board's text is public wording, so the pull request carries `sunny-review`.
- A board whose clock runs more than 45 seconds ahead of the director's phone never shows a banner. Phones and smart TVs set their clocks from the network, so this should be rare.
- When the phone app gets push notifications, it can reuse `spotCalls` from `packages/domain/src/board.ts`.

## Links

- Issue #254; journeys plan J5; #263 (follow a player, same call rule); #246 (TV board restyle)
