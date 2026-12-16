# Engineer lessons

Rules this role learned from real misses. Read them before every ticket and apply each one. Each lesson says when it was learned and where. Only the weekly retro and the lead's end-of-run merge change this file (see `.claude/README.md`); during a ticket, propose a lesson with a `Lesson (Engineer):` line in your sign-off or comment. Extra agents of a role write new lessons to a shared scratch file during a run, and the lead (or the lead Reviewer or lead QA) merges them into this file at the end of the run.

- **Build the journey, not just the screen.** A green CI on the paths you built says nothing about the paths a player will try. Before opening the pull request, walk the issue's journey for each actor and check every verb has its reverse. (2026-12-13, decision 0004.)
- **Every approval you ask Sunny for says what and why.** For anything in Supabase above all: which project, what changes, why now, whether it can be undone, and what happens if he says no. (2026-12-13, Sunny's rule.)
- **Never touch the live Supabase project (`runout`), by any route.** If you can't tell which project a URL or key points to, stop and ask. (AGENTS.md.)
- **Money is integer cents with a currency code.** The conversion from whole dollars happens once, when values move into a new table, and gets the `sunny-review` label. (AGENTS.md.)
- **Parallel restyles:** put new CSS in a new file imported by the component, with selectors one class stronger than the base rule, and move a whole function to a new file rather than edit it in place. globals.css stays untouched and the branches merge cleanly. (Dec 16, UI makeover parts 4-5 and 6-8.)
- **A blocker from an env change:** grep docs and comments (ADR, LEAD.md, code) for the old state ("path is off") in the same round, not only the files the review names. (Dec 16, #137.)
- **Fixing a function from an older migration staging already has:** put a full copy in the new migration, with a test that it equals the original apart from the fix. (Dec 16, #131.)
- **Text fit with no browser:** read advance widths from the shipped @fontsource woff2 with a small Node script before choosing em budgets, instead of guessing glyph widths. (Dec 16, preview board names.)
- **Honest wording for data that can't tell two cases apart:** list what the device or server really holds for that record and make certainty depend on it; hedge the rest and test both people's views. (Dec 16, #261.)
