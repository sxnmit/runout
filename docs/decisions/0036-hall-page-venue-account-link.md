# 0036: Link a hall page to the venue account behind its plans (#344)

Status: assumed (medium), by the Runout lead on Dec 23 (logged in the team's decision trail), carried out in the pull request for #344.

The problem: a hall's public page (`public.venue_profiles`, migration 0190) and the venue account that runs the room (`venue.venues`, 0005) are two records. Membership plans hang off the venue account (0180), so a hall page couldn't know which plans were its own, and players had no way from a hall to its plans. 0034's D-V01 left the link for later.

## Decisions

- ASSUMED (medium) D-L01: a nullable `venue_profiles.venue_id` points at `venue.venues` (migration 0191). Additive and reversible: every hall starts unlinked, and the migration's header gives the undo. Deleting the venue account clears the link; deleting the hall page leaves the account alone. Not a merge of the two records: they keep their own owners and rules.
- ASSUMED (medium) D-L02: who may link: the hall page's owner (with the venue staff role) or an admin, who is also an owner or manager of that venue account, the same people who make its plans. Plain staff can't. Unlinking needs only the hall page, so its owner can always undo a link, even after leaving the account. The server checks first (`@runout/domain/venue-finder` `mayLinkAccount`); `server_venue_profile_link` checks again under locks (the hall's row, a lock on the account's id, then the account's row for share, so a staff change at the same moment is waited for and then seen). The Data API and the server's login can't write the column (row level security on, no grants).
- Small D-L03: one venue account backs at most one hall page (a unique index, and "already linked to another hall page" from the route). A chain with one account per location links each location's page to its own account.
- Small D-L04: the link is public: the hall page and the finder carry `venueAccountId`. Plans are already public by venue account (`GET /api/v1/memberships/venues/:id/plans`), so the id gives nothing away.
- Small D-L05: the hall page shows the linked account's open plans (name, price, how often, event discount), cheapest first, and a "See plans and join" link to the existing plans page; joining and paying stay there. A linked hall with no open plans says so.
- Small D-L06: the edit page offers only the venue accounts where the signed-in user is an owner or manager (from `GET /api/v1/venues`).

## Not done here

- The plans page still has the heading "Become a member" without the venue's name (also noted on #344); naming it needs the plans route to return the venue's name. Follow-up.
