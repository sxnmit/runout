# D-V: Venue finder area (build scope Dec 17)

Status: assumed (medium items marked), carried out in the three venue finder pull requests (schema and domain, routes, pages). The Merger renumbers this record at merge time.

Sunny's scope (Dec 17): venue profiles (name, address, hours, tables, photos as addresses only, contact), staff edit their own profile gated by the venue staff role, a public finder by city and by distance with the browser location opt-in and a city fallback, each venue's upcoming events, hide or delete a venue. No paid map or geocoding service, no new accounts.

## Decisions

- ASSUMED (medium) D-V01: a venue profile is its own public table (`public.venue_profiles`, migration 0190), apart from `venue.venues` (0005), which is a venue's private running of the room (tables, rates, sessions, staff roles). Linking a profile to a running venue is left for later.
- ASSUMED (medium) D-V02: the venue staff account that lists a venue becomes its owner. Only an owner who still holds the venue staff role, or an admin, can edit, hide, delete or post events. There is no way yet to add a second owner (follow-up). One account can own at most 10 venues (spam guard).
- ASSUMED (medium) D-V03: upcoming events are posted by the venue's staff (name, start, optional end, optional Runout event code linking its public page, optional note). They are not pulled from tournaments, whose stored copy has only a free-text venue name. An event counts as upcoming until its end, or 6 hours after its start when no end is given. Events over for 30 days are cleared when the next one is posted. At most 50 upcoming per venue.
- ASSUMED (medium) D-V04: public reads (finder and venue pages) need no sign-in and are counted per connection, 120 a minute.
- ASSUMED (medium) D-V05: when an owner deletes their Runout account, their venues stay listed with no owner; only an admin can then change or delete them. The account data export does not list owned venues yet (the export is the accounts area's function; follow-up for that area). Venue contact details are the business's, and the editor says so.
- Small D-V06: coordinates are typed in by staff (the editor says how to copy them from any map app). Distance is the haversine formula, the same in SQL (finder) and in the domain (tests check they agree). Default radius 25 km, at most 250 km, at most 50 results. City search matches a key with case, accents, punctuation and extra spaces removed.
- Small D-V07: the browser location is read only after a tap on "Use my location", rounded to 4 decimals (about 11 m) before it is sent, used for that one search, and never logged or stored. The events app allows `geolocation=(self)` on every page (this site only, camera and microphone stay off), because the browser keeps the policy of the first page loaded and an in-app link to `/venues` would otherwise block the tap (Reviewer on #317). Only the venue finder calls it.
- Small D-V08: photos are https addresses only (no user name or password in them), at most 8; Runout stores no pictures. Pages load them with no referrer. The editor reminds staff to use pictures they have the right to share.
- Small D-V09: a hidden venue gives the same "no such venue" answer as a missing one to anyone but its owner and admins, so an id says nothing.
- Small D-V10: admins moderate any venue with the existing admin role; the accounts role table is not changed.
- Small D-V11: migrations 0190-0199 are their own block (`BLOCK_STARTS` gains 190), apart from Memberships' 0180-0189, so the two areas land in any order.
