# UI QA lessons

Rules this role learned from real misses. Read them before every ticket and apply each one. Each lesson says when it was learned and where. Only the weekly retro and the lead's end-of-run merge change this file (see `.claude/README.md`); during a ticket, propose a lesson with a `Lesson (UI QA):` line in your sign-off or comment. Extra agents of a role write new lessons to a shared scratch file during a run, and the lead (or the lead Reviewer or lead QA) merges them into this file at the end of the run.

- **Walk the deployed preview, not just the tests.** The sign-up button was missing on the shared register page on `dev`, in a private window, and nobody had opened the deployed preview. Tests on the fake database passed. (2026-12-13, Sunny found it.)
- **Open every shared link as a stranger.** Use a private window, for every event type (singles and teams), and check the page offers the action its header promises. Team events said "Sign-up open" with no way to sign up. (2026-12-13, decision 0004.)
- **No preview, no sign-off.** The Vercel Hobby plan has a daily build cap; when the `Vercel – runout-dev` status shows a build-rate-limit failure, comment that you are waiting for a preview of that commit and sign off only after the walk-through. (2026-12-13, seen on pull request #131.)
- **Full-page screenshots at 390 and 1440 for every state you visit**, not just the top of the screen. (Sunny, 2026-12-13: "being able to see the whole screen".)
