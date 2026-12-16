"use client";

import { useEffect, useSyncExternalStore } from "react";

type Theme = "auto" | "light" | "dark";
const THEME_KEY = "runout:theme";
const themeListeners = new Set<() => void>();

function readTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    return saved === "light" || saved === "dark" ? saved : "auto";
  } catch {
    return "auto";
  }
}

/** The page colour behind the phone's top bar, per theme. Matches --ground. */
const BAR = { light: "#F6F7F9", dark: "#0C0E12" } as const;

/** Points the phone's top bar at the chosen theme, or back at the device's own setting on auto. */
function paintBar(theme: Theme): void {
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((meta) => {
    const own = meta.media.includes("dark") ? BAR.dark : BAR.light;
    meta.content = theme === "auto" ? own : BAR[theme];
  });
}

function paintTheme(theme: Theme): void {
  if (theme === "auto") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  paintBar(theme);
}

/**
 * Runs in the page's head before anything draws, so a saved Light or Dark choice never
 * flashes the device's own theme first. Put it in a <script> in each app's root layout.
 * ThemeInit repeats the top bar part once the meta tags exist.
 */
export const themeScript = `(function(){try{var t=localStorage.getItem(${JSON.stringify(THEME_KEY)});if(t==="light"||t==="dark")document.documentElement.dataset.theme=t;}catch(e){}})();`;

function writeTheme(theme: Theme): void {
  try {
    if (theme === "auto") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Private mode or blocked storage: the choice still applies for this visit.
  }
  paintTheme(theme);
  themeListeners.forEach((l) => l());
}

function subscribeTheme(listener: () => void): () => void {
  themeListeners.add(listener);
  return () => themeListeners.delete(listener);
}

/** Applies a saved light/dark choice on every page. Mounted once in the layout. */
export function ThemeInit() {
  useEffect(() => paintTheme(readTheme()), []);
  return null;
}

export function ThemeToggle() {
  const theme = useSyncExternalStore<Theme>(subscribeTheme, readTheme, () => "auto");
  const next: Theme = theme === "auto" ? "dark" : theme === "dark" ? "light" : "auto";
  return (
    <button className="icon-btn" onClick={() => writeTheme(next)} aria-label={`Theme: ${theme}. Tap to change`}>
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
        <circle cx="9" cy="9" r="7.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M9 1.5a7.5 7.5 0 0 1 0 15z" fill="currentColor" />
      </svg>
      {theme === "auto" ? "Auto" : theme === "dark" ? "Dark" : "Light"}
    </button>
  );
}
