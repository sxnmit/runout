# 0051: A hall's owner or manager downloads its member list as a CSV file

Status: assumed (medium and small), by the Builder on Dec 26, for audit gap "no member list export for the hall (counter check, mailing)". Migration `0244_members_export_audit.sql`. Builds on 0180 (memberships) and 0100 (the audit log, ids only).

## Context

A hall keeps a list at the counter to check members in, and wants a copy for its own records. The web member list already shows its staff each member's display name, plan, status and paid-through date. A downloaded file leaves Runout for good, so who may take it, what is in it and how it is recorded matter more than for a look at the list.

## Decisions

- Medium D-MX01: only the hall's owner or a manager may download it (the same roles that run plans and cancel members). Plain staff still see the list, and are told in plain words that only an owner or manager can download it; anyone not on the staff, and any hall that doesn't exist, get the same refusal as for the list, so nothing is learned.
- Medium D-MX02: the file holds exactly what the list shows that role and nothing more: name (or "A player" with none), plan, status in the list's words, started, paid through and ends. Never an email, phone, account id, membership id, Stripe id or a price. The list's status filter applies, so a hall can take only active members.
- Small D-MX03: every cell goes through the results export's `csvCell`: a value starting with =, +, -, @, tab or carriage return gets a leading apostrophe so a spreadsheet shows it as text, and RFC 4180 quoting; a UTF-8 byte order mark so Excel reads accents.
- Medium D-MX04: each download writes one audit entry, `venue.members_exported`, with the account, the hall's id and the row count (no names, no plans, not which members), in the same database transaction as the read, so a file goes out only when its entry is kept. This needs a new audit action and an audited server function, so it takes migration 0244 (the brief preferred none; the audit log refuses actions it doesn't list, and the server's login can't write it directly). Not held: it adds one function and widens the action check by reading it.
- Small D-MX05: limits: 10 downloads an hour and 30 a day per account, counted before the role check, refused ones included, on top of the per-minute count every memberships route adds to (`MEMBER_EXPORTS_PER_HOUR`, `MEMBER_EXPORTS_PER_DAY`).
- Medium D-MX06: dates are written as YYYY-MM-DD in Toronto time (`EXPORT_TIMEZONE`). The memberships routes don't read a hall's own time zone, and every hall today is in Ontario. A hall elsewhere would need its zone read (a change to 0180's venue read).
- Small D-MX07: Runout keeps no copy. The reply is JSON like every memberships route, never cached, and the browser saves it as a file. The page says to keep it private and delete it when no longer needed; the privacy notice draft and retention.md say the venue then holds that copy under its own duties.
