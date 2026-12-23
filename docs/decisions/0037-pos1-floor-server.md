# 0037: POS1, the floor through the server

Status: decided (all small), carried out in the POS1 pull request (agent/pos1-floor-server). Plan: the POS plan's slice POS1 (logic migration slices 6 and 7).

The floor's tables, rates, table time and tabs now have server routes (`packages/api/src/server/venue-floor-handle.ts`, `venue-floor.ts`), a store (`packages/db/src/venue-floor-store.ts`) and migration 0221's `server_floor_*` functions. The old path (0006's `start_session`, `start_tab`, `end_session`, `move_session` and direct updates) is unchanged. Starting, ending and moving go through the same statements 0006 runs (moving calls `move_session` itself), so both paths answer in the same words and leave the same rows (the parity tests check this step by step).

## Decisions

- Small D-P01: floor requests have their own per-user counter, 300 a minute (`FLOOR_ACTIONS_PER_MINUTE`), apart from the venue routes' 120. A counter phone reads the floor every 5 seconds (POS2) while staff start, end and move table time, so sharing the staff counter would refuse a busy night's taps. The unsigned counter (30 a minute per address) is shared with the venue routes.
- Small D-P02: a tab or table time name is cleaned exactly as `venue.tidy_label` cleans it on a UTF-8 database (Postgres's regex `\s` set, checked against the database), and a leading U+FEFF is dropped too. The database keeps a leading U+FEFF, but UTF-8 decoders drop it on the way back, so a name starting with one could never be read back as typed. A table name and a rate label are trimmed the same way and held to 0005's 40 characters.
- Small D-P03: changing a table or a rate reads the current row in the same transaction, then writes all its fields (0221's functions take every field, as the server decided them). Two managers changing different fields of one table at the same instant: the later write wins whole. Rare, and both see the result.
- Small D-P04: `apps/venue` and `apps/events` type-check with `target` ES2020 (was ES2017). Both import `@runout/api/server`, which now reaches `@runout/domain/venue` (BigInt literals). `noEmit` is on, so this changes no build output; Next builds with its own compiler.
- Small D-P05: the floor reply's times are read from the database as whole milliseconds, and totals so far are computed by `@runout/domain/venue-floor` at the server's clock (`asOf`), so the phone can show the same number from the reply at any clock.
- Small D-P06: if 0221's own role check refuses (a role changed between the server's read and the step, in one transaction), tables and rates answer 403 (managers only) and everything else 404 (no such venue).
