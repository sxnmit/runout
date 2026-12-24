// shadcn/ui's class helper (components/shadcn), the same as the phone app's lib/utils.ts: joins
// class names and lets a later Tailwind class win over an earlier one. tailwind-merge only knows
// Tailwind's stock names and reads any text-<word> it doesn't know as a colour, so the kit's
// type steps (text-caption to text-display) and corners (rounded-control, rounded-box) are
// taught to it here, from the kit itself.
import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";
import { TYPE_STEPS } from "@runout/ui/kit";

const KIT_RADII = ["control", "box"] as const;
const RADIUS_GROUPS = ["", "s", "e", "t", "r", "b", "l", "ss", "se", "ee", "es", "tl", "tr", "br", "bl"].map((side) => (side ? `rounded-${side}` : "rounded"));

const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      "font-size": [{ text: [...TYPE_STEPS] }],
      ...Object.fromEntries(RADIUS_GROUPS.map((group) => [group, [{ [group]: [...KIT_RADII] }]])),
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
