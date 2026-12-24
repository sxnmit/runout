# Checks from lessons

Sunny asked us (Dec 17) to apply two ideas: corrections become checks, not prose, and architecture is enforced mechanically. This page lists the corrections reviewers and QA kept making, and what each one became.

When a review or QA finding can be a lint rule, a type rule or a test, the builder adds that check in the same pull request and adds a row here. Role files and lessons keep only the judgment calls a check can't make.

Where the checks live:
- ESLint configs: `apps/events/eslint.config.mjs`, `apps/venue/eslint.config.mjs`, `apps/mobile/eslint.config.mjs`, `packages/domain/eslint.config.mjs` (run by `npx turbo run lint`).
- Source-scanning tests: `.github/scripts/checks-from-lessons.test.mjs` (run by `node --test .github/scripts/*.test.mjs`). The same file lints a small probe in each app, so dropping a rule from a config fails the gate too, not only breaking it.

Both run in the local gate. Sources read: the scratch lessons for Reviewer, Engineer, Backend QA, UI QA and Merger, the team notes, the merge rehearsal review, and the Reviewer's "changes requested" sign-offs on 20 code pull requests (Dec 12 to 17).

## The table

| Finding | How often | Check added, or why not |
|---|---|---|
| Client code reaching the database or server code directly: a Supabase client, `@runout/db`, the database actions in bare `@runout/api`, or `@runout/api/server` in a screen, component or hook | Raised in the logic migration slice reviews (#189, #212, #216, #221, #225, #229), with #212 blocked on it | **Architecture rule.** `no-restricted-imports` in the events, venue and mobile configs: screens, components and hooks reach data only through the app's data layer, `@runout/api/client`, `@runout/api/contract` and `@runout/domain`. Server routes (`app/api/**`) are exempt. Importing a package's `src/` files directly is banned too. Allowlist: `apps/events/lib/store.ts` and `lib/signup-api.ts`, the old fallback (#286). |
| A server module refused only on direct import, not when it comes in through another module | 1 (#189) | Test: every package's `./server` export reaches `server-only` in its import graph. |
| `security definer` function without `set search_path = ''` | 5 PRs (#77, #80, #131, #137, #229), plus issue #126 | Test: every definer function in a migration sets a search path, and it is `''`. Allowlist: 0001, 0002, 0003, 0010, 0011 use `= public` and can't be edited (#126). |
| `security definer` function not revoked from anon and authenticated by name (Supabase grants them directly, so revoking from `public` alone is not enough) | 4+ PRs (#77, #137, #225, #229) and the notes (Dec 16) | Test: in each migration after the legacy ones, every definer function is revoked from `public`, `anon` and `authenticated` by name, or granted to one of them on purpose in the same file. The `service_role` revoke stays a judgment call: that role exists only on Supabase, and Backend QA checks it on staging. |
| A catch-all `default` (or a final `return offline`) hides a new outcome kind another pull request adds | #270, and the merge of #131/#250 that added the outcome; a Reviewer lesson | Type-aware rule `@typescript-eslint/switch-exhaustiveness-check` in `packages/domain/src` and `apps/events/lib`, with a default not counting as exhaustive. If-chains that end in a catch-all stay a judgment call. Typed lint runs only there to keep the gate's memory low. |
| A new decision record without its row in `docs/decisions/README.md` | 3 (#266, #270, #276) and a Reviewer lesson | Test: every `docs/decisions/NNNN-*.md` has an index row. |
| Two branches take the same decision or migration number | 5+ in the notes (0013 to 0017, 0015 twice, 0020 twice) | Test: decision and migration numbers are unique in the tree. Branches can still collide while open; the test fails the merge branch that brings both in. |
| A live region rendered together with its text (`{msg && <p aria-live>}`), which screen readers usually skip | 2 (#166/#278) in Engineer and UI QA lessons | `no-restricted-syntax` in the events and venue configs: no `aria-live` element directly inside `&&` or `? :`. |
| Errors swallowed silently | AGENTS.md rule; reviews flagged catch-everything wrappers (#178 sign-up settings) and "catch and carry on" fallbacks (#137) | `no-empty` with empty catch blocks refused in all three apps: an empty catch must say why in a comment. A catch that returns a default is still a judgment call. |
| Domain rules reading the clock or dice inside a rule | Flaky domain test (`0199` matched `updatedAt`), time-window lessons on #276 | `no-restricted-syntax` in `packages/domain/src`: `Date.now()`, `new Date()` and `Math.random()` only as a parameter default (`now = Date.now()`, like `rng = Math.random`). Allowlist: `engine.ts` and `teams.ts` (#287). |
| Rule logic kept inside React hooks or tied to storage or network | 3 (#267, #270, #276) | `no-restricted-imports` and `no-restricted-globals` in `packages/domain/src`: no React, Next, Expo, Supabase, other Runout packages, `node:*`, `fetch`, storage, `window`, `document` or timers. |
| Focus lost when a button unmounts itself | 4 PRs (#263, #264, #131, #250) | Judgment call, stays in role file: needs a browser. The builder adds `toBeFocused` checks to the e2e spec in the same pull request. |
| CSS tests that read one selector or sum `px` miss an override from another sheet or a token | 2 (#273, #131) | Judgment call, stays in role file. |
| A fallback for a missing migration tested only on PGlite (postgres.js aborts the whole transaction) | 1 (#137, 3 rounds) | Judgment call, stays in role file: the race file on Postgres 16 is the check. |
| Migration lock order and deadlocks under live writes | 2 (#131 0014, #137 0011) | Judgment call, stays in role file (Backend QA's rolling-load harness). |
| Trusting a stale copy after a phone wakes | 3 rounds on #276 | Judgment call, stays in role file: each fix gets a domain test with old-copy looks. |
| A client record kept across reloads that an older or newer app version leaves behind | 3 (#267, #270, #278) | Judgment call, stays in role file. |
| Look-alike names (hidden characters, case folding) | 3 rounds on #278 | Judgment call, stays in role file (fuzz list in Backend QA lessons). |
| A workflow's spend switch in a step instead of the job's `if`; `git --output` in bot allow rules | 1 each (#142) | Judgment call for now. These can become a js-yaml test once #142's workflows are on dev. |
| Scratch tests left in a package's `tests/` folder inflate test counts | 2 (#265) | Judgment call, stays in role file: the local gate runs from a clean checkout, which already drops untracked files. |
| Contact-leak asserts that match a random request id (`555`) | 2 files (#137) | Judgment call, stays in role file. The clock rule above removes the `updatedAt` half of this flake for new rules. |
| Docs not updated with the change | Several (#212, #186) | Judgment call, stays with the Reviewer (AGENTS.md "Docs ship with the change"). |
| Semantic merge conflicts between pull requests | Rehearsal, 3 fixes | Judgment call, stays with the Merger: run each touched package's tests at every step. |

Considered and not added, because no finding showed them: timers without cleanup in components, and raw `useEffect` data fetching. Add a row and a check here if a review finds one.

## Adding a check

1. Put the rule in the narrowest config that covers the files (or a test in `.github/scripts/checks-from-lessons.test.mjs` when ESLint can't say it).
2. Add a probe to the test file that the rule must fail, so the check can't be dropped by accident.
3. Fix every existing violation, or list it in an explicit, commented allowlist that names an issue to empty it.
4. Add a row to the table above.

No new npm packages: use ESLint's own rules and the plugins already in the lockfile (typescript-eslint, react, react-hooks, jsx-a11y, import).
