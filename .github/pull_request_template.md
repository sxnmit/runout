## Ticket

<!-- The issue this finishes, as "Closes #N". Work with no issue gets one first (docs/process/workflow.md).
     "Process" stands in for an issue only when every file needs no QA (docs/, .github/, *.md, lint and type settings)
     and nothing under apps/ or packages/ changes. Any package.json or package-lock.json change needs an issue. -->

## Before

<!-- What a player, captain, director or venue staff member saw or could do before this change. For a new feature, what was missing. -->

## After

<!-- What they see and can do now, for every actor the issue's journey names, including errors, empty states and undo/cancel paths. -->

## How

<!-- The approach in a short paragraph: files, tables, functions, migrations (with their number). -->

## Decisions and assumptions

<!-- Links to docs/decisions/NNNN-*.md for every non-obvious choice or assumption, each with its size
     (small: decided and documented; medium: assumed, documented, Coordinator tells Sunny; major: work stopped, see the record).
     "None" is accepted here and nowhere else. -->

## Test evidence

<!-- What you ran and what passed: unit, PGlite, API/MCP contract, Playwright specs (by file), load or race tests.
     Each acceptance criterion in the issue maps to a test or a QA step. Say what is not covered and why. -->

## Local gate

<!-- Required. Paste the block that `.github/scripts/local-gate.sh <this PR's number>` printed, unchanged:
       Sign-off: Local gate: passed
       Head: <full 40-character sha>
       <counts and the log path>
     The Head line must be this pull request's head: after every push, run it again and paste the new block.
     It must say passed. The local gate is the check for dev (LEAD.md, "The local gate"). Into main, GitHub Actions
     checks it instead: write "Into main: GitHub Actions". -->

## Browser proof

<!-- Required. For a change people see or use: before and after screenshots at phone and desktop width, and what you
     saw happen when you used it (clicked, typed, reloaded, went offline), on the runout-dev preview or the local run.
     Otherwise write "No UI change". -->

## Sign-offs

<!-- Sign-offs are PR comments, never written here. The process gate reads them (docs/process/roles.md):
       Sign-off: Reviewer: approved          (or: changes requested)
       Head: <full 40-character sha of the commit reviewed>
       <what was checked>
       Lesson (Reviewer): <optional>
       Role: Reviewer
     A new push needs fresh sign-offs. -->
Required: Reviewer on every pull request; UI QA when the `needs-ui-qa` label is on; Backend QA when `needs-backend-qa` is on. The `Process gate` check shows which are still missing.

### Merge checklist

- [ ] README/docs updated for any setup, structure, command, env var or architecture change, or N/A
- [ ] Sunny's decisions this carries out are marked "answered, in #N" on the Notion Waiting on Sunny page and in the Agent decision log, and the Roadmap is updated if it changes a phase's scope or order or the decision changes the plan, with links on the Docs closed line (Coordinator or project lead), or N/A
- [ ] Migration applied to staging after merge (coordinator), or no migration

Model: <!-- The model that wrote this change, for example Sonnet or Opus (AGENTS.md, "Models"). -->

Docs closed: <!-- Engineer: the docs/decisions record this carries out; "N/A, no decision; changes phase X" when it carries out no decision of Sunny's but changes phase X's scope or order; or N/A when it carries out no decision and changes no phase. Coordinator or project lead, before merge: links to the Waiting on Sunny entry marked "answered, in #N", the Agent decision log entry, and the Roadmap if a phase's scope or order or the plan changed (the Roadmap link alone for a phase change with no decision; AGENTS.md, "Decisions close in the same pull request"). -->

<!-- screenshots:start -->
<!-- screenshots:end -->
