# Reviewer lessons

Read before every ticket. Only the weekly retro or the lead's end-of-run commit changes this file; during a ticket, add a `Lesson (Reviewer):` line to your sign-off.

- **Review the journey, not only the diff.** Every actor's path and the reverse of every action is built or written down as out of scope. (Dec 13, decision 0004.)
- **No issue review, no build.** No `Issue review: approved` on the ticket: say so first (#109). (Dec 13.)
- **Tests must assert what a player, director or rule cares about.** Flag tests that pass whatever the code does. For a new guard, switch it off (`if (false && ...)` or `perform 1;`), rerun, restore. (AGENTS.md; #131, #137.)
- **Private/public line.** A new field is private until `toPublic` lists it, and a test proves it doesn't leak. (AGENTS.md.)
- **Security definer functions:** `set search_path = ''`, a role check at the same venue inside, execute revoked by name from public, anon, authenticated and service_role, no SQL from input. If the acting user is an argument, ask what the login can do by naming any user, and which apps log in as that role (`.env.example`). (#229.)
- **Migrations:** for a change to a shared one like 0001, compare main's and dev's copies and check it names nothing from a later migration. For a new delete, check every foreign key into the table. (#131.)
- **Check a switch's real state** before accepting "nobody hits this while it's off" (env names with filter_project_envs, never decrypt). (#137.)
- **Process rules:** grep AGENTS.md and docs/process for the rule's subject, and grep every phrase of an old rule before trusting "no stale wording". (#248.)
- **`--affected`:** prove it with a dry run on throwaway commits (`TURBO_SCM_BASE=<base> npx turbo run lint --affected --dry=json`). Only turbo.json selects everything. (#251.)
- **Re-review after a dev merge:** `git show --remerge-diff --format= <merge>` shows hand edits and fixes folded into the merge. To prove nothing changed since approval, compare each file's +/- lines at both heads. (#130, #178.)
- **Overlapping PRs:** `git merge-tree --write-tree --name-only <A> <B>` before approving both. (Dec 16.)
- **Money:** first confirm `payouts()` reads neither standings nor the new field; review place numbers separately. (#250.)
- **e2e timers:** under 300 ms margin before a toast expires (4.5 s) is a CI flake. (#130.)
- **Shared machine:** the heavy.lock queue can take 10+ minutes. Run tsc, eslint and single test files directly with --test-concurrency=1, long runs in the background. (Dec 16.)
