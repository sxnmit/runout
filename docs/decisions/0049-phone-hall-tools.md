# 0049: Hall owners and staff get the web's hall tools on the phone

Status: assumed (medium and small), by the Builder on Dec 26, for the audit's memberships gap "Phone has no hall owner or staff tools at all" and its small gap "Venue invite links don't open the phone app". No migration and no new server route. Builds on 0006 (venue access roles) and the memberships contract (`/tmp/team/memberships-contract.md`, `docs/specs/memberships-journeys.md`).

## Context

On the web a hall's people can make, edit and close membership plans, see the member list and cancel a member, invite staff and remove them, edit the hall page, and accept a venue invite. The phone had none of it: its hall page could only send an owner to the web, and an invite link always opened the browser.

## Decisions

- Medium D-H01: the phone uses the web's own routes and nothing else: `/api/v1/venues/**` and `/api/v1/invites/{peek,accept}` (venue-handle.ts), `/api/v1/memberships/venues/:id/{plans,members}/**` (memberships.ts) and `/api/v1/venue-profiles/**` (venue-finder-handle.ts). The web reaches none of these by a direct database call, so no route was added. The server checks every role again; the phone only keeps a button away from someone it would refuse.
- Medium D-H02: who sees what. Me shows **Your venues** only to a signed-in person whose venue accounts or hall pages list something, or who has a venue invite waiting on this phone; nobody else sees hall tools. Inside, the roles are the web's: anyone on a venue's staff sees the staff list, the plans and the members; owners and managers change plans and cancel members; only owners invite, cancel invites, change roles and remove people. Plain staff get the lists without the buttons. A hall page's editor opens only for its owner or a Runout admin (`canEdit`). Someone not on a venue's staff sees the same sentence whether or not the venue exists.
- Small D-H03: the memberships screen reads the caller's own venue list first; when the venue isn't on it, the plans and members are never asked for.
- Small D-H04: removing someone from the staff, leaving a venue and cancelling a member each open a confirm sheet first (the web cancels a member in one tap; the phone asks, since a cancel can't be taken back by the staff). Closing a plan to new members stays one tap, as on the web, because Reopen undoes it.
- Medium D-H05: an invite link is made by the server and shown once, built on this build's web site (`WEB_ORIGIN`, so it works against the server that made it). The owner shares it with the phone's share sheet (React Native's own Share; the web build copies it). The link is never kept on the phone. Nothing is emailed or texted, as on the web.
- Medium D-H06: the phone claims `/venue-invite` (app.json, `apps/mobile/lib/links.ts`, `apps/events/lib/app-links.ts`). The token rides in the link's fragment and is read with expo-linking, as the league team invite is. Until the person is signed in with a finished account it waits in the phone's secure store for at most a day (the web keeps it in localStorage for a day). It is dropped when they join, or when the server says it was used, ran out, is not valid or they are already on the staff; a wrong-email answer keeps it so they can sign in as the invited address. The token only ever goes in a POST body to Runout's server. A link opened another way can be pasted on the invite screen.
- Small D-H07: the phone's hall page editor covers everything the public page shows (name, address, map spot, hours, time zone, tables, contact, photo addresses, about) and hide or list again. Posting events on the page, linking the venue account behind its plans, the hall's leagues and deleting the page stay on the web, and the editor opens it. Making a new venue or listing a new hall page stays on the web too (Your venues says so). Hours are typed as 24-hour HH:MM: no time picker package is approved, and no dependency was added.
- Small D-H08: the hall page form (`@runout/api/venue-form`) and the plan form (`@runout/api/plan-form`) moved into the api package so the web and the phone share one conversion; the web's own files re-export them, with no change in behaviour.
- Small D-H09: no payment step anywhere on these screens: joining a plan and paying stay exactly as they are (Stripe test only; iPhone membership payment waits on Sunny).
- Small D-H10: when someone else signs in (or anyone signs out), every hall screen drops what it shows, an invite link most of all, before reading again. A reread that gets no answer keeps what was loaded, marked as old; a refusal drops it.

## Not done here

- Putting a Runout event at a venue from the phone (audit gap "a director can't put their own event at a hall") is another builder's change.
- A member list export for the hall is a separate small gap.
- Browser screenshots: this machine has no browser. The screens are pressed in Node tests; UI QA's walk on `runout-dev` covers the look.

## How to check

`apps/mobile/tests/hall-tools.test.ts` (every step over the real api helper with a recording fetch: the exact calls, nothing sent for a refused role, the last-owner rule, confirm before remove and cancel, the invite token's life on the phone, and privacy: no venue data for someone not on its staff, nothing of the last person after a sign-in change, the token never in an address, no payment or join calls) and `apps/mobile/tests/hall-tools-screens.test.ts` (the real screens drawn and their buttons pressed, by role, and the Me row).
