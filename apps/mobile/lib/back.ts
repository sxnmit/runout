// Where the root stack's Back control goes (components/stack-header.tsx). Every screen
// pushed on top of the tabs shows it, so no screen is a dead end (UI QA F1, PR 329).
// Kept free of React Native so tests run it in Node.

/** The tab bar's group: its screens draw the tabs, so they show no Back. */
export const TABS_ROUTE = "(tabs)";

/** The screen everyone can go back to when nothing is under this one. */
export const HOME_PATH = "/";

export type BackTarget = { kind: "back"; label: "Back" } | { kind: "home"; label: "Home"; href: typeof HOME_PATH };

/**
 * Back to the screen underneath when there is one. A screen opened straight from a link (a
 * shared event, a QR code, a page reload on the web) has nothing under it, so the control
 * goes Home instead and says so.
 */
export function backTarget(canGoBack: boolean): BackTarget {
  return canGoBack ? { kind: "back", label: "Back" } : { kind: "home", label: "Home", href: HOME_PATH };
}

/**
 * The top padding of a screen's content. Under the stack header the header already sits
 * below the status bar, so the screen only adds its 16 px edge; without one (the tabs) the
 * screen clears the status bar itself.
 */
export function screenTopPadding(headerShown: boolean, insetTop: number): number {
  return headerShown ? 16 : insetTop + 16;
}

/**
 * Whether a screen's vertical scroll shows its bar. Off in the web build, where a desktop browser
 * would draw a scrollbar inside the phone-shaped screen (review 2); react-native-web turns false
 * into scrollbar-width: none. Phones keep their own scroll indicator.
 */
export const showsScrollBar = (os: string): boolean => os !== "web";
