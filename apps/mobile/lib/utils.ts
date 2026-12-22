// React Native Reusables' class helper: joins class names and lets a later Tailwind class
// win over an earlier one (className="px-6" passed to a Button replaces its own px-4).
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
