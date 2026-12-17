# Runout theme: one dark look

Decided Dec 16, 2026 by Sunny, after seeing mockups that mixed a dark header with light cards: "it seems like we can't stick to a theme", then "Dark is good". Mockups: "Runout mockups: new look" (claude.ai artifact, Dec 16 version), Notion page "Mockups: a new look for the 3 player screens".

## Rules

1. **Dark only.** Dark page, dark cards, dark TV board. No light version of any screen, no light/dark toggle, no switching by the device's setting.
2. **One accent.** `--accent` (Runout blue) marks what you can press or what is happening now: buttons, links, focus, the live dot, "up next". Nothing else is blue.
3. **Pool ball colours are the only other colours,** and they mean lives (the 3 ball is 3 lives). A dark ball (2, 4, 6, 7, 8) gets a `--ball-ring` edge so it reads on a dark card.
4. **Colours live in one file:** `packages/ui/src/theme.css`. UI code uses `var(--token)`, never a hex, `rgb()`, `hsl()` or a named colour. Need a new colour? Add a token there, with a contrast check.
5. **Readable:** every text pair meets WCAG AA (4.5:1, or 3:1 for large text and control edges).

## Tokens (dark values)

| Token | Value | Use |
| --- | --- | --- |
| `--ground` | #0c0e12 | page |
| `--card` | #151922 | cards, rows, form |
| `--raised` | #1d2330 | table number tile, meter track |
| `--line` | #272d38 | dividers, card borders (decorative) |
| `--edge` | #6b7587 | input borders (3.8:1 on card) |
| `--ink` | #eef1f6 | text |
| `--muted` | #9aa4b2 | secondary text (6.2:1 or more) |
| `--accent` | #7c97ff | the one accent |
| `--accent-ink` | #0c0e12 | text on an accent button |
| `--accent-soft` | #1b2445 | pill and live-status fill |
| `--ball-1` to `--ball-8` | real pool ball colours | lives |
| `--ball-face`, `--ball-ink` | #ffffff, #0e1116 | the white circle and number on a ball |
| `--ball-ring` | #9aa4b2 | edge of dark balls |
| `--amber` | #fdb022 (light today: #b54708) | "go and look" text and border (match time on table; 8.8:1 on amber-soft, 5.2:1 in light) |
| `--amber-soft` | #2a1f0b (light today: #fffaeb) | fill behind amber |

Today the dark values sit in the `[data-theme="dark"]` block and the new tokens in `:root`. Slice 1 makes the dark values the only `:root` block.

## The check

`.github/scripts/theme-check.mjs` scans `apps/` and `packages/ui/src` (not tests) and fails on:

- a raw colour outside `theme.css` (in CSS anywhere, in TS/TSX inside a string);
- a light-theme variant anywhere, `theme.css` included: `prefers-color-scheme`, `data-theme="light"`, `color-scheme: light`, a `.light` class, a `"light"` theme value, `useColorScheme()`.

It runs in the local gate through `node --test .github/scripts/*.test.mjs` (`theme-check.test.mjs`), which also checks the dark token pairs' contrast. Run it alone with `node .github/scripts/theme-check.mjs`.

**Allowlist.** Lines that broke the rules before Dec 16 are listed, with a comment, in `ALLOWLIST` in `theme-check.mjs`. The build slice that fixes a line deletes its entry in the same pull request; an entry that no longer matches fails the check, so the list only shrinks. Adding an entry needs the Designer's or Reviewer's OK in the pull request.

## Slices

Built after the core tournament fixes, one screen or component per pull request, each with before/after screenshots. The plan is kept by the team; the first is "dark only: one `:root`, no toggle, dark browser bar and app colours".
