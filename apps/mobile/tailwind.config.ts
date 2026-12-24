// Tailwind for NativeWind. Every colour, type size and corner comes from the design kit
// (@runout/ui/tailwind reads packages/ui/src/theme.css), so nothing is styled here.
import { createRequire } from "node:module";
import type { Config } from "tailwindcss";
import { runoutPreset } from "@runout/ui/tailwind";

// NativeWind's preset ships as CommonJS with no types; its docs load it with require.
const nativewindPreset = createRequire(import.meta.url)("nativewind/preset");

export default {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  presets: [nativewindPreset, runoutPreset()],
} satisfies Config;
