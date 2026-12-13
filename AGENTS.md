# Working on Runout

Runout runs real pool tournaments with real money on the table. A bug on the night is public and expensive, so the bar is: small, tested, and boring to read.

## The board

The board is the doc `roadmap.md` in the Pool Tournament Hosting Project on claude.ai (its path in the Project is `claude/roadmap.md`). It is not in this repo. Read it with the Projects tool before starting, and find the item you are working on. When you open the pull request, move the item to its new column, add the pull request number, and put the item's ID in the pull request title. Work that has no item gets one first.

A write to the doc replaces all of it. Read it right before you write, change only your own rows, and write the whole thing back, so you never undo someone else's change. If the Project is not reachable (a scheduled run, say), carry on without it and say in the pull request description which board change is needed.

## Before any change is done

`npm run check` must pass. It runs lint, type-check, unit tests and the browser tests. CI runs the same on every pull request.

## Quality bar

- **Rules live in `packages/domain` as pure functions** (`engine.ts`, `teams.ts`): no UI, storage or network. Every rule change comes with a unit test.
- **Every user-facing flow has a browser test** in `apps/events/e2e/`. New screens add to them.
- **The director's device is the source of truth.** Screens open from local data first and never wait on the network.
- **Private data never reaches the public copy.** `toPublic` lists fields one by one on purpose. A new field is private until added there, and the tests check for leaks.
- **Money is whole dollars in integers.** No floats.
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
