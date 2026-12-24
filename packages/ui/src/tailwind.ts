// The design kit as a Tailwind preset, for NativeWind in the phone app (and any app that
// moves to Tailwind). Values come from theme.css through ./kit, so no colour is written here.
// Runs in Node at build time (Tailwind loads it), which is why it may read the file.
//
// Colour names follow shadcn/ui, which React Native Reusables' components use (background,
// foreground, primary, muted-foreground, border, input, ring...), plus Runout's own:
// raised, felt, edge, status-*, ball-*. The palette is replaced, not extended, so Tailwind's stock
// colours (blue-500 and the rest) don't exist and every colour on screen is a kit colour.
// Sizes and corners are replaced the same way: text-caption to text-display, and
// rounded-control, rounded-box, rounded-full. Spacing stays Tailwind's 4px steps, whose
// 1, 2, 3, 4, 6 and 8 are the kit's 4, 8, 12, 16, 24 and 32 (tests check it).

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseKit, TYPE_STEPS, type Kit } from "./kit.ts";

/** The token file's text, read from this package. */
export function themeCss(): string {
  return readFileSync(join(dirname(fileURLToPath(import.meta.url)), "theme.css"), "utf8");
}

/** The kit, read from theme.css. */
export function readKit(): Kit {
  return parseKit(themeCss());
}

/** Tailwind theme values for a kit. */
export function tailwindTheme(kit: Kit) {
  const c = kit.color;
  return {
    colors: {
      transparent: "transparent",
      current: "currentColor",
      background: c.ground,
      foreground: c.ink,
      card: { DEFAULT: c.card, foreground: c.ink },
      popover: { DEFAULT: c.raised, foreground: c.ink },
      primary: { DEFAULT: c.accent, foreground: c.accentInk, strong: c.accentStrong },
      secondary: { DEFAULT: c.raised, foreground: c.ink },
      muted: { DEFAULT: c.raised, foreground: c.muted },
      accent: { DEFAULT: c.accentSoft, foreground: c.ink },
      destructive: { DEFAULT: c.status.danger, foreground: c.ground },
      border: c.line,
      input: c.edge,
      ring: c.accent,
      raised: c.raised,
      felt: c.felt,
      edge: c.edge,
      status: { ...c.status },
      ball: { ...Object.fromEntries(c.balls.map((v, i) => [String(i + 1), v])), face: c.ballFace, ink: c.ballInk, ring: c.ballRing } as Record<string, string>,
    },
    // [size, { lineHeight }] as a tuple, the shape Tailwind's types want (the web's tailwind.config.ts checks it).
    fontSize: Object.fromEntries(TYPE_STEPS.map((s) => [s, [`${kit.type[s].size}px`, { lineHeight: `${kit.type[s].lineHeight}px` }] as [string, { lineHeight: string }]])),
    borderRadius: { none: "0px", control: `${kit.radius.control}px`, box: `${kit.radius.box}px`, full: `${kit.radius.pill}px` },
  };
}

/** The preset for a tailwind.config: `presets: [runoutPreset()]`. */
export function runoutPreset() {
  return { theme: tailwindTheme(readKit()) };
}
