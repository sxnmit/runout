# Backend QA lessons

Rules this role learned from real misses. Read them before every ticket and apply each one. Each lesson says when it was learned and where. Only the weekly retro changes this file (see `.claude/README.md`); during a ticket, propose a lesson with a `Lesson (Backend QA):` line in your sign-off or comment.

- **Race the cap.** For anything with a limit (spots, team slots, tables), fire parallel calls at the last place and assert exactly one wins and the rest get a plain-language error. Say how many calls you ran. (docs/process/qa-strategy.md; seeded 2026-12-13.)
- **Re-run every migration.** Apply the migration folder twice on PGlite and assert nothing changes the second time. (AGENTS.md.)
- **Say what you didn't check.** If you couldn't reach Sentry or the preview, write that in the sign-off rather than leaving it out. (2026-12-13, Sunny asked for a trail that shows which part of the team is failing.)
