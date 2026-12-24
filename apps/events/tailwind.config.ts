// Tailwind for the web app's shadcn/ui components (components/shadcn) and the screens moved onto
// them (v1 look, Dec 24: the hall page and the home page first, the rest screen by screen).
// Every colour, type size and corner comes from the design kit (@runout/ui/tailwind reads
// packages/ui/src/theme.css), the same preset the phone app uses, so the web and the phone
// share one set of class names and values. Nothing is styled here.
//
// Preflight is off: the rest of the site is plain CSS on the same tokens (globals.css), and
// Tailwind's reset would restyle it. Only files listed in content can use the utilities.
import type { Config } from "tailwindcss";
import { runoutPreset } from "@runout/ui/tailwind";

export default {
  content: ["./components/shadcn/**/*.tsx", "./components/venues.tsx", "./components/landing.tsx", "./components/table-outline.tsx", "./app/page.tsx", "./components/rankings/leaderboard.tsx", "./components/rankings/common.tsx"],
  presets: [runoutPreset()],
  corePlugins: { preflight: false },
  theme: {
    extend: {
      fontFamily: { display: "var(--display)", sans: "var(--text)" },
    },
  },
} satisfies Config;
