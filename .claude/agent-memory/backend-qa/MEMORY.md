# Backend QA lessons

Read before every ticket. Only the weekly retro or the lead's end-of-run commit changes this file; during a ticket, add a `Lesson (Backend QA):` line to your sign-off.

- **Race the cap.** Fire parallel calls at the last place; exactly one wins, the rest get a plain error. Say how many calls ran. Give each sign-up its own IPv4 x-real-ip (the limit groups IPv6 by /64), or the 429 decides it. (qa-strategy.md; #249.)
- **Force the order.** Hold the event lock and watch pg_stat_activity (`wait_event_type = 'Lock'`). Routes read before they lock, so to test route-first, start the route and wait for one waiter before the other caller. (#137.)
- **Deadlocks:** a new lock in a trigger can deadlock with older triggers' row updates. Test save-vs-sign-up interleavings; 0003 shows it as `rows_error = 40P01`, the server as 500. Run the same on dev's migrations as a control. (Dec 16.)
- **Re-run every migration** in number order and in staging's order. Snapshot table md5s, ACLs, md5 of prosrc, policies, triggers and indexes; run twice. Order every json_agg by a real column. (AGENTS.md; Dec 16.)
- **Default privileges:** staging grants new public functions to anon, authenticated and service_role; revoke all three by name. Locally, create service_role and an `alter default privileges` line first. (#229.)
- **Security definer role matrix:** test as the server login (wrong role, cross-venue, right role) and say what the login can do by passing any user id. (#229.)
- **SQL traps:** a failed query in postgres.js `begin()` aborts the transaction even if caught; use one transaction or a savepoint per refused call. A stable function sees the snapshot from before a volatile call in the same select. (#137.)
- **Public leaks:** check with a select on tournaments; GET /api/v1/events/:id needs the director key. (#137.)
- **Timing:** report the margin, not pass/fail; raise latency until it breaks. (#249.)
- **Staging's real versions** (Postgres 17; tests use 16): check read-only and say what you couldn't verify, Sentry and previews included. (Dec 13, #249.)
- **Before calling a regression:** check NOTES.md flakes ("555" in request ids, 503 lock timeouts at high load), rerun alone, report both. SIGKILL means out of memory. Run DB files one at a time or turbo --concurrency=2. (Dec 16.)
- **postgresStore keeps node alive:** timed process.exit in after(), wrap in `timeout`, or heavy.lock stays held. (#131.)
- **Read the latest Reviewer sign-off on the same head** first; an env change can turn a gap into a blocker. (#137.)
