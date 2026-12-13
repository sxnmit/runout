# Engineer lessons

Rules this role learned from real misses. Read them before every ticket and apply each one. Each lesson says when it was learned and where. Only the weekly retro changes this file (see `.claude/README.md`); during a ticket, propose a lesson with a `Lesson (Engineer):` line in your sign-off or comment.

- **Build the journey, not just the screen.** A green CI on the paths you built says nothing about the paths a player will try. Before opening the pull request, walk the issue's journey for each actor and check every verb has its reverse. (2026-12-13, decision 0004.)
- **Every approval you ask Sunny for says what and why.** For anything in Supabase above all: which project, what changes, why now, whether it can be undone, and what happens if he says no. (2026-12-13, Sunny's rule.)
- **Never touch the live Supabase project (`runout`), by any route.** If you can't tell which project a URL or key points to, stop and ask. (AGENTS.md.)
- **Money is integer cents with a currency code.** The conversion from whole dollars happens once, when values move into a new table, and gets the `sunny-review` label. (AGENTS.md.)
