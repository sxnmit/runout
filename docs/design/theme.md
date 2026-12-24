# Runout theme: one dark look

Decided Dec 16, 2026 by Sunny, after seeing mockups that mixed a dark header with light cards: "it seems like we can't stick to a theme", then "Dark is good". Mockups: "Runout mockups: new look" (claude.ai artifact, Dec 16 version), Notion page "Mockups: a new look for the 3 player screens".

## Rules

1. **Dark only.** Dark page, dark cards, dark TV board. No light version of any screen, no light/dark toggle, no switching by the device's setting (done Dec 24: one `:root` block, toggle removed).
2. **One accent: nine-ball yellow** (`--accent`, Dec 24 v1 look). It marks what you can press, what is happening now (live is yellow, never red), the current tab and the winner. One filled yellow thing per screen: the next step.
3. **Felt is a surface, not an accent.** `--felt` sits only under things that are a table: table number tiles, the live table strip, the hall hero. Never a button.
4. **Pool ball colours mean lives** (the 3 ball is 3 lives). A dark ball (2, 4, 6, 7, 8) gets a `--ball-ring` edge so it reads on a dark card.
5. **Colours live in one file:** `packages/ui/src/theme.css`. UI code uses `var(--token)`, never a hex, `rgb()`, `hsl()` or a named colour. Code that needs a plain value (browser bar, manifest, the phone's SVG wordmark) imports `@runout/ui/kit.json`, generated from theme.css by `npm run kit` in packages/ui; a test fails when it is stale. Need a new colour? Add a token there, with a contrast check.
6. **Readable:** every text pair meets WCAG AA (4.5:1, or 3:1 for large text and control edges).

The full direction (type, density, scores, standings, money, empty states, motion, per-screen notes) is the Designer's v1 look note, Dec 24.

## Tokens

| Token | Value | Use |
| --- | --- | --- |
| `--ground` | #0a0d0c | page (near-black, faint green cast) |
| `--card` | #131917 | cards, rows, form |
| `--raised` | #1b2320 | current nav pill, number tiles, meter track |
| `--felt` | #0f3d2e | table surfaces only |
| `--line` | #26302c | dividers, card borders (decorative) |
| `--edge` | #6b7b75 | field and control edges (4.0:1 on card) |
| `--ink` | #f2f5f3 | text |
| `--muted` | #9caaa4 | secondary text (5.0:1 or more, felt included) |
| `--accent` | #ffc72c | nine-ball yellow, the one accent |
| `--accent-ink` | #0a0d0c | text on a yellow button |
| `--accent-soft` | #2e2610 | yellow pill fill (LIVE, You) |
| `--ball-1` to `--ball-8` | real pool ball colours | lives |
| `--ball-face`, `--ball-ink` | #ffffff, #0e1116 | the white circle and number on a ball |
| `--ball-ring` | #9caaa4 | edge of dark balls |

## The wordmark

`packages/ui/src/wordmark.ts` holds the one geometry: "runout" in a round monoline with the o drawn as a yellow pool ball and its white face. The web apps draw it through `Logo`/`Wordmark` (`@runout/ui`), the phone app through `components/brand/wordmark.tsx`. The ball alone is `MARK`.

## The design kit (Dec 22)

The sizes and status colours every screen shares, from the design audit (Notion "Design audit", D11, D16, D20 to D22, D27). They are tokens in `theme.css` too:

| Tokens | Values | Use |
| --- | --- | --- |
| `--type-caption` to `--type-display` | 13, 15, 17, 20, 28, 40 px | the only six text sizes (caption, small, body, subhead, title, display) |
| `--leading-body`, `--leading-heading` | 1.5, 1.15 | line height for body text (caption to body) and headings (subhead up) |
| `--space-1` to `--space-6` | 4, 8, 12, 16, 24, 32 px | every gap and padding; boxes pad 16 px |
| `--radius-control`, `--radius-box`, `--radius-pill` | 10, 16, 999 px | fields and buttons, cards, pills |
| `--status-live`, `-ok`, `-caution`, `-danger` | #ffc72c, #5fdc9e, #ff9b50, #ff8a7a | happening now (the accent), done or paid, needs a look (orange, never the accent), a real problem or a delete (4.5:1 or more on ground, card and raised) |

The field edge is `--edge`. `packages/ui/src/kit.ts` reads the values from `theme.css` as plain numbers (`@runout/ui/kit`), and `packages/ui/src/tailwind.ts` turns them into a Tailwind preset (`@runout/ui/tailwind`), which the phone app's NativeWind uses: React Native has no CSS variables, so this keeps `theme.css` the one place values are written. The preset replaces Tailwind's palette, sizes and corners, so `text-caption` to `text-display`, `rounded-control`, `rounded-box`, `rounded-full` and the kit's colours are the only ones; colour names follow shadcn/ui (`background`, `primary`, `muted-foreground`, `input`...) so React Native Reusables components work as they are. Pool balls use their true colours.

The web app (apps/events) uses the same preset through Tailwind 3 with preflight off (`apps/events/tailwind.config.ts`, `postcss.config.mjs`), for shadcn/ui components in `apps/events/components/shadcn` (Card, Badge, Button). So a web screen and its phone screen use the same class names for the same look. Preflight stays off so the screens still on plain CSS are untouched; a file only gets Tailwind's utilities once it is listed in the config's `content`. The hall page and the start page are the first two on it (Dec 24).

## The check

`.github/scripts/theme-check.mjs` scans `apps/` and `packages/ui/src` (not tests) and fails on:

- a raw colour outside `theme.css` (in CSS anywhere, in TS/TSX inside a string);
- a light-theme variant anywhere, `theme.css` included: `prefers-color-scheme`, `data-theme="light"`, `color-scheme: light`, a `.light` class, a `"light"` theme value, `useColorScheme()`.

It runs in the local gate through `node --test .github/scripts/*.test.mjs` (`theme-check.test.mjs`), which also checks the dark token pairs' contrast. Run it alone with `node .github/scripts/theme-check.mjs`.

**Allowlist.** Lines that broke the rules before Dec 16 are listed, with a comment, in `ALLOWLIST` in `theme-check.mjs`. The build slice that fixes a line deletes its entry in the same pull request; an entry that no longer matches fails the check, so the list only shrinks. Adding an entry needs the Designer's or Reviewer's OK in the pull request.

## Slices

Built after the core tournament fixes, one screen or component per pull request, each with before/after screenshots. The plan is kept by the team; the first is "dark only: one `:root`, no toggle, dark browser bar and app colours".
