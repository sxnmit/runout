---
name: Defect
about: Something wrong or missing, found in review, QA, after merge or by Sunny (docs/process/qa-strategy.md)
labels: [defect]
---

## What happened

<!-- One or two sentences. -->

## Severity

<!-- Add one label and say why:
     severity:high    wrong results, lost or leaked data, money wrong, someone blocked with no way forward, crash on a main flow
     severity:medium  works but confusing, missing undo/cancel with a workaround, broken secondary state, accessibility failure
     severity:low     cosmetic, wording, minor layout
     Also add gap:slipped if this is a hole in the user journey that should have been in the original issue. -->

## Steps to reproduce

1.

## Expected

## Actual

## Where

<!-- Environment (preview URL, dev, local PGlite), commit SHA, device and width (390 / 1440 / TV), actor (player, captain, director). Made-up data only. -->

## Evidence

<!-- Screenshots (full page), logs, failing test, Sentry issue link. No real names, phones or director keys. -->

## Found by and in

<!-- Role (Reviewer, UI QA, Backend QA, Sunny) and the issue or pull request it was found in. Which stage should have caught it? -->

## Missed by

<!-- Only when this was found after its pull request merged. Add one label for the role that should have caught it,
     and say why in a line (docs/process/workflow.md#defects-and-process-misses):
       missed-by:reviewer     the diff or issue review should have seen it
       missed-by:ui-qa        the browser walk-through or E2E should have hit it
       missed-by:backend-qa   the contract, race, load or migration tests should have hit it
       missed-by:pm           the journey or test plan left it out
       missed-by:engineer     built wrong and no test covered it
       missed-by:coordinator  a stage was skipped or it merged on a red gate
     Found before merge: leave this empty. -->
