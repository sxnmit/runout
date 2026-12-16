# 0014: Sign-up QR code: vendored encoder, fixed colours, what it shows and when

- **id:** 0014
- **date:** 2026-12-16
- **role:** Engineer
- **type:** decision
- **size:** small
- **status:** proposed

## Context

Directors want players at the venue to scan the sign-up link instead of typing it (#258). That needs a QR encoder, and new npm dependencies weren't approved. A few smaller choices came with it.

## Decision

- **Encoder:** Project Nayuki's QR Code generator (TypeScript, MIT), vendored in `apps/events/components/qr/qrcodegen.ts` with its licence header, converted from a namespace to ES module exports and otherwise unchanged ([THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md)). Its tests compare it module for module with codes made by toqr, a separate MIT encoder already in the lockfile through Expo's CLI, used only to make the fixtures once.
- **Colours:** the code is always black (`#000000`) on white (`#ffffff`) with a 4-module quiet zone, in both themes. This is the one place that doesn't use the theme's colour tokens, because scanners expect dark modules on a light ground. The frame around it uses the tokens.
- **Error correction:** Medium (about 15%), raised by the encoder when that costs no extra size. A smudged phone or glare on a TV still scans.
- **Only the public sign-up link:** `signupLink(origin, kind, id)` in `lib/share-links.ts` is the only thing that makes the QR's link, takes no key, and returns a `SignupLink` type that the QR component requires. The Share buttons build their links in the same file, so the QR and Share always point at the same page.
- **Team events too:** Show QR also sits beside "Share sign-up page" for team events and encodes their public sign-up board (`/live/<id>`), since that is their sign-up link.
- **When it shows:** the director's Show QR is there whenever its Share button is, sign-ups open or not (the page it opens explains a closed sign-up). The board's panel shows only while sign-ups are open and the tournament is in setup, read from the same public sign-up summary the register page reads, every 10 seconds while the screen is visible.

## Alternatives

- An npm QR package: not approved. Writing our own encoder: more risk than a vendored, widely used one.
- Theme-coloured modules in dark mode: light modules on a dark ground fail on many phone scanners.
- Encoding the live view link for lives tournaments: players would then need a second tap to reach the form.

## Consequences

- Upstream fixes to qrcodegen are not picked up automatically; the file is stable and the notice records the source and its hash.
- The board makes one more small public read every 10 seconds while sign-ups could be open, and none once the tournament has started.

## Links

- Issue #258
