# PM lessons

Rules this role learned from real misses. Read them before every ticket and apply each one. Each lesson says when it was learned and where. Only the weekly retro and the lead's end-of-run merge change this file (see `.claude/README.md`); during a ticket, propose a lesson with a `Lesson (PM):` line in your sign-off or comment. Extra agents of a role write new lessons to a shared scratch file during a run, and the lead (or the lead Reviewer or lead QA) merges them into this file at the end of the run.

- **Write the reverse of every verb.** If a player can sign up, write how they cancel; if a director can start a tournament, write how they stop and delete it, and what happens to its sign-ups. (2026-12-13, Sunny found players couldn't unregister and directors couldn't stop or delete; decision 0004.)
- **Write the journey of every actor the feature touches, not only the one Sunny named.** Team events showed "Sign-up open" with no way for a captain to register a team, because the ticket only described the director and the single-player form. (2026-12-13, decision 0004, #80.)
- **A shared link is a journey.** Whenever a ticket adds or changes something a director shares, write what a stranger sees when they open that link in a private window, for every event type. (2026-12-13, decision 0004.)
- **Questions that shape the data model are major, not assume-and-go.** Which pool formats to support is a breaking-change question: stop that piece, label `needs-sunny`, and move the team to other work. (2026-12-13, Sunny's correction in chat.)
