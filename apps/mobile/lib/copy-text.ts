// Copies text to the browser's clipboard, for the web build only (a phone has no clipboard
// without expo-clipboard, which the app doesn't use; there the text is selectable instead).
// The same clipboard step as the share helper's fallback (components/director/export/
// share-sheet.ts, shareTextOnWeb, left as is because tests/fix-qa-r1-manage.test.ts pins its
// source), for screens with their own Copy button. Copies nothing anywhere else.

/** The part of the browser's navigator this needs. */
export type ClipboardNavigator = { clipboard?: { writeText(text: string): Promise<void> } };

/** "copied" when the browser took the text, "failed" when there is no clipboard or it refused. */
export async function copyText(text: string, nav: ClipboardNavigator | undefined = globalThis.navigator as ClipboardNavigator | undefined): Promise<"copied" | "failed"> {
  if (!nav?.clipboard) return "failed";
  try {
    await nav.clipboard.writeText(text);
    return "copied";
  } catch {
    // Blocked (no permission, page not focused): the caller says to copy it by hand.
    return "failed";
  }
}
