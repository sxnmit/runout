// Runout's paper theme, taken from apps/events/app/globals.css so the app and
// the live view look like one product. Keep the two in step.

export type Theme = {
  ground: string;
  card: string;
  line: string;
  ink: string;
  muted: string;
  accent: string;
  accentInk: string;
  ok: string;
  balls: string[];
};

export const light: Theme = {
  ground: "#f6f7f9",
  card: "#ffffff",
  line: "#e3e6eb",
  ink: "#0e1116",
  muted: "#5b6472",
  accent: "#2f5bff",
  accentInk: "#ffffff",
  ok: "#067647",
  balls: ["#f2b705", "#2f5bff", "#d92d20", "#6941c6", "#e8590c"],
};

export const dark: Theme = {
  ground: "#0c0e12",
  card: "#151922",
  line: "#272d38",
  ink: "#eef1f6",
  muted: "#9aa4b2",
  accent: "#7c97ff",
  accentInk: "#0c0e12",
  ok: "#6ce9a6",
  balls: ["#f2b705", "#7c97ff", "#f97066", "#a78bfa", "#e8590c"],
};
