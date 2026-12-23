// React Native Reusables' class helper: joins class names and lets a later Tailwind class
// win over an earlier one (className="px-6" passed to a Button replaces its own px-4).
//
// tailwind-merge only knows Tailwind's stock names, and it reads any text-<word> it doesn't
// know as a colour. The kit replaces the type sizes (text-caption to text-display) and the
// corners (rounded-control, rounded-box), so without this config "text-foreground text-body"
// lost its colour and "text-small text-primary" lost its size. The names come from the kit
// (TYPE_STEPS, the preset's borderRadius), so a new step can't be missed here.
import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";
import { TYPE_STEPS } from "@runout/ui/kit";

/** The kit's own corner names; "none" and "full" are Tailwind's and already known. */
export const KIT_RADII = ["control", "box"] as const;

const RADIUS_GROUPS = ["", "s", "e", "t", "r", "b", "l", "ss", "se", "ee", "es", "tl", "tr", "br", "bl"].map((side) =>
  side ? `rounded-${side}` : "rounded",
);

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
