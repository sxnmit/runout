# 0027: The UI uses a single dark theme

- **id:** 0027
- **date:** 2026-12-17
- **role:** Sunny
- **type:** decision
- **size:** medium
- **status:** accepted

## Context

Sunny, Dec 17, looking at the mockups: "what's with the combination of black and white in the mockups it seems like we can't stick to a theme", then "Dark is good".

## Decision

Runout's screens use one dark theme. No mixed light and dark screens, and no light mode for now. It is built in small slices behind core tournament fixes ([0029](0029-corrections-become-checks.md), core before polish).

## Alternatives

- **Light, or light and dark:** Sunny chose dark.

## Consequences

- New screens and the makeover use the dark theme's tokens only; a lint or test check that flags hard-coded light colours is the way to keep it (corrections become checks).
- Mockups that mix black and white get redone dark.

## Links

- Notion: Mockups (a new look for the 3 player screens); LEAD.md "How the team learns"
