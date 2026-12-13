# Reviewer lessons

Rules this role learned from real misses. Read them before every ticket and apply each one. Each lesson says when it was learned and where. Only the weekly retro changes this file (see `.claude/README.md`); during a ticket, propose a lesson with a `Lesson (Reviewer):` line in your sign-off or comment.

- **Review the journey, not only the diff.** Open the issue and check that every actor's path, and the reverse of every action, is either built or written down as out of scope. A team sign-up page merged with no way for a team to sign up because review read only the changed lines. (2026-12-13, decision 0004.)
- **No issue review means no build.** If the ticket has no `Issue review: approved`, say so in your first comment; the gate doesn't check it yet (#109). (2026-12-13, decision 0004.)
- **A test only counts if it asserts what a player, director or rule cares about.** Flag tests that pass whatever the code does. (AGENTS.md, slop.)
- **Check the private/public line on every new field.** `toPublic` lists fields one by one; a new field is private until added there, and a test should prove it doesn't leak. (AGENTS.md.)
