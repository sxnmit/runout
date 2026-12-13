# Working on Runout

Runout runs real pool tournaments with real money on the table. A bug on the night is public and expensive, so the bar is: small, tested, and boring to read.

## How work flows

1. **Tickets are GitHub issues** in this repo. Phases are milestones (`Phase 0 · Foundations`, `Phase 1 · Players and registration`). Labels: `agent-ready` means an agent can pick it up, `needs-sunny` means a human step is in it, `phase-N` says which phase. Take an `agent-ready` issue, and say in it that you have started. Work that has no issue gets one first.
2. **Branch** from `dev` as `agent/<issue-number>-<short-name>`, for example `agent/41-card-draw`. One ticket per branch, one branch per pull request.
3. **Open the pull request into `dev`**, with the issue number in the title and `Closes #N` in the description.
4. **CI must be green.** It runs lint, type-check, unit tests, the PGlite database tests and Playwright on every pull request. Each pull request also gets a Vercel preview on the `runout-dev` project, which talks to the staging Supabase project, never the live one.
5. **A second agent reviews** the diff against this file. Merge into `dev` yourself only when CI is green on the latest commit, nothing the review raised is still open, and the pull request has no `needs-sunny` label. A pull request that touches anything under "Where to stop and ask Sunny" waits until Sunny says so in it.
6. **Only Sunny merges `dev` into `main`.** `main` is production. Never push to `main`, open a pull request into `main`, or change what production runs.

## Where to stop and ask Sunny

Stop, leave the pull request or issue open with a short note of what you need, and label it `needs-sunny`, for any of these:

- Anything that reaches `main` or production. Sunny does that step, not you.
- Changes to money logic: payouts, fees, refunds, Stripe.
- Database migrations that change or delete existing data.
- Anything that texts, emails or charges a real person.
- A new paid service or a new third-party account.
- Moving to the next phase, or changing a phase's order.
- Text players will read in public: the live view, the board, sign-up pages.

## Databases

- **Never read from or write to the live Supabase project** (`runout`) by any route: SQL, the Supabase MCP, the CLI or a key in an env file. It holds real tournaments. If you cannot tell which project a URL or key points to, stop and ask.
- **Build your own local database** from `packages/db/supabase/migrations`. The PGlite tests in `packages/db/tests` do this for you; use the same approach for anything new.
- **Staging** (`runout_local` on Supabase) is shared and backs the `runout-dev` previews. Put only made-up data there. It is on the free plan and pauses after a quiet week, so a preview that cannot reach it may only need it woken.

## Error monitoring

Sentry is wired into `apps/events` and stays off until `NEXT_PUBLIC_SENTRY_DSN` is set. Nothing that names a player, a phone number or a director key may reach Sentry: keep `dataCollection` off and keep URL fragments stripped (`apps/events/sentry.shared.ts`).

## Before any change is done

`npm run check` must pass. It runs lint, type-check, unit tests and the browser tests through Turborepo. The browser tests need Playwright's Chromium (`npx playwright install chromium` in `apps/events`).

If the change adds a screen or changes how one looks, add or update its entry in `apps/events/e2e/screens.spec.ts` (see Screenshots in pull requests).

## Screenshots in pull requests

A pull request that changes what someone sees shows the changed screens in its description, before and after. CI makes the pictures, since agents' sandboxes have no browser:

- The `Screenshots` workflow (`.github/workflows/screenshots.yml`) runs on every pull request into `dev` that touches `apps/events`, `packages/domain` or `packages/ui`. It runs `apps/events/e2e/screens.spec.ts` on the fake database at a fixed time, at phone (390 wide) and desktop (1440 wide) size, and the board at TV size.
- It pushes the pictures to the orphan branch `screenshots` (`pr-<number>/<commit>/`) and writes them into the description between `<!-- screenshots:start -->` and `<!-- screenshots:end -->`. Screens that differ from `dev` show `dev`'s picture beside the new one; the rest sit in a collapsed list. When you edit the description, keep those two markers; the next push rewrites what is between them.
- **To add a screen**, add one entry to `SCREENS` in `screens.spec.ts`: a `name` (the file becomes `<name>.<device>.png`), a `title` for the table, `devices` if it is not phone and desktop, and `open`, which sets up made-up data with the helpers there (`d.director(event)`, `d.open()`, `d.openSignups(id, spots)`), goes to the page and waits for it to settle. Use made-up names, `555` phone numbers and `example.com` emails only.
- `npm run screens` in `apps/events` makes the same pictures locally in `apps/events/screenshots/` where Chromium is installed. The job never blocks merging.

## Quality bar

- **Rules live in `packages/domain` as pure functions** (`engine.ts`, `teams.ts`): no UI, storage or network. Every rule change comes with a unit test.
- **Every user-facing flow has a browser test** in `apps/events/e2e/`. New screens add to them.
- **The director's device is the source of truth.** Screens open from local data first and never wait on the network.
- **Private data never reaches the public copy.** `toPublic` lists fields one by one on purpose. A new field is private until added there, and the tests check for leaks.
- **Money is integers, never floats.** The tournament JSON in `apps/events` stores whole dollars today. Every new table stores whole cents with a currency code (`2050` and `CAD` for $20.50); convert by multiplying by 100 once, when values move into a new table. That conversion is money logic, so it needs Sunny's sign-off like a payout or fee change.
- **Errors a director can cause are thrown with a plain-language message** and shown as a toast. Never fail silently.
- **Change `packages/db/supabase/migrations` only by adding statements that are safe to re-run.** `packages/db/tests/db.test.ts` runs the script on a real Postgres engine, so a change to it comes with a test there.

## What counts as slop here

Remove it when you see it, in its own small pull request with no behaviour change:

- Code nothing calls, exports nothing imports, and options nothing sets.
- The same logic written twice. Shared director behaviour belongs in `apps/events/lib/use-event.ts` and `apps/events/components/shell.tsx`.
- Comments that restate the code. Keep comments that explain why.
- Lint or type suppressions, `any`, and non-null assertions outside tests.
- Abstractions with one caller and no second one in sight.
- Tests that assert nothing a user or a rule cares about.

Do not "improve" working rules code for style alone, and never merge a cleanup that changes behaviour or weakens a test.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
