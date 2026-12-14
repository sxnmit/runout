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
- [ ] Migration applied to staging after merge (coordinator), or no migration

Model: <!-- The model that wrote this change, for example Sonnet or Opus (AGENTS.md, "Models"). -->

<!-- screenshots:start -->
<!-- screenshots:end -->
