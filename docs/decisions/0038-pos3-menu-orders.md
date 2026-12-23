# 0038: POS3, the menu and orders through the server

Status: decided (small), carried out in the POS3 pull request (agent/pos3-menu-orders). Plan: the POS plan's slice POS3 (issue #55 on the server path). The lead's answers to the Tester's questions are in the team's decisions log (Dec 23, POS3 questions).

The venue's menu and the food and drink on a tab now have server routes (`packages/api/src/server/venue-menu-handle.ts`, `venue-menu.ts`), a store (`packages/db/src/venue-menu-store.ts`) and migration 0222's tables (`venue.menu_items`, `venue.order_lines`) and functions (`server_menu_*`, `server_tab_line_*`, `server_tab_lines`). The rules are in `packages/domain/src/venue-menu.ts`; 0222's functions and checks are the database's backstop, in the same words. Every floor reply's tab now carries its lines and `itemsCents`. Screens are a later slice.

## Decisions

- Small D-M01: adding a line takes no idempotency key (no route here uses one yet). The web and phone screens disable the add button while it saves. Revisit if QA finds doubled lines.
- Small D-M02: stock is taken and given back inside the same transaction as the line, under the item's row lock (tab for share, then item for update; a take-off locks the tab, the line, then the item). The count's check (never below zero) is the backstop. A manager's count replaces the count outright, and the update takes every field it isn't given from the row as it finds it, so a price change never undoes stock an add just took.
- Small D-M03: a tab or item the venue doesn't have is raised by 0222 as `no_data_found` with a fixed message, which the server answers as 404 naming the field (`tabId`, `menuItemId`); a line the tab doesn't have comes back as null (404 `lineId`).
- Small D-M04: a menu item's currency is held to its venue's by a key (`(venue_id, currency)` to `venue.venues (id, currency)`), as 0005 holds a rate's, so the venue's currency can't change while it has items or lines. A trigger fills it in when it is left out.
- Small D-M05: 0222's helper that builds a tab with its lines is plpgsql, so it names 0221's `server_floor_tab_json` only when it runs. A database built without 0221 (POS1's own adds-only test) still takes 0222.

## Not built here (on the Waiting page for Sunny)

- Voids with a required reason (the lead's medium assumption: any staff, reason required, logged) and editing a line's quantity (small: open, unpaid lines only, logged). The Tester's tests fix `DELETE .../lines/:lineId` as taking no body and `PATCH .../lines/:lineId` as 404, and 0222's columns and function arguments without a reason, so both wait for the tests to change first.
- Discounts and comps, split bills, separate food and drink tax: money rules, not built.
