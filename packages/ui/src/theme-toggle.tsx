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

function paintTheme(theme: Theme): void {
  if (theme === "auto") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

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
