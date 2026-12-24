# Design checklist (every change to a screen)

Added Dec 15 from two design reels Sunny shared: "10 tips to unslop your website" and the hierarchy rule (one big element per screen, one or two medium ones, everything else small and quiet, set by size and colour strength). The full audit of today's screens is the Notion page "Design audit: Runout screens against your two design reels" (findings D1 to D15 and seven queued fix slices).

UI QA answers each question from the QA walk-through's screenshots of every screen the change touches, in its UX and aesthetic critique ([qa-strategy.md](qa-strategy.md), step 4). UI QA signs off after code review, so whoever merges (the Coordinator or project lead) checks the UI QA sign-off on a pull request labelled `needs-ui-qa` answers them before merging ([workflow.md](workflow.md#6-merge-to-dev)). A "no" is a finding with a severity like any other: usually `severity:low` or `medium`, and `medium` or higher when it hides the next step or invites a wrong tap.

1. **One big thing.** Can you name the one biggest thing on each screen, and is it what this person came for? Only one or two medium things, the rest small and quiet?
2. **One main button.** Exactly one filled main button in view, and is it the next step?
3. **Settings aren't buttons.** On/off settings and statuses shown as switches, ticks, pills or text, not as filled buttons?
4. **Colour means something.** Warning and accent colours only where they set something apart from its neighbours, not on every row?
5. **No box in a box.** Every border separates something real or tappable, with no card nested in a card for no reason?
6. **No repeated labels.** No small label above a heading or button that repeats its words? Labels that name a list are fine.
7. **Room to breathe.** Two-line text not touching its box, and line spacing of at least 1.4? When the picture can't tell, UI QA reads the line height from the CSS and says so.
8. **States say what to do.** Empty, error, success and closed states say in the biggest text what happened and what to do next, with each error next to the field it belongs to?
9. **Light and dark, every size.** Checked in light and dark, at phone and desktop (and TV for the board)? Until the walk-through shoots dark mode, UI QA reads the change's colours from the theme tokens in `packages/ui/src/theme.css` and says so.
10. **Nothing pulses.** No pulsing or looping animation on working screens (the director's, the player's, the live view)?

What doesn't apply: smooth gradients, grain and cursor parallax are marketing-page tips and don't belong on the working screens. Short animation when a result lands fits the TV board and the spectator view, and respects reduced motion.
