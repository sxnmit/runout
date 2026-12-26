// The draw sheet on the director's share screen, without React: the words, what goes to the
// phone's share sheet, and what the card says after. The sheet itself is
// @runout/domain/director/draw-sheet (public copy only: names and lives).
//
// Why text: printing straight from the app needs a print package (expo-print) and a picture of
// the bracket needs a screenshot package; neither is in the app's approved packages. So the sheet
// goes out as plain text through the phone's own share sheet. On an iPhone that sheet has Print;
// on Android it goes to any app that prints or keeps notes, or by email to print elsewhere. The
// card says so. Plain .ts so Node tests load it: the share sheet comes in as a port.

import { drawSheetText, drawSheetTitle } from "@runout/domain/director/draw-sheet";
import type { Tournament } from "@runout/domain/engine";

export const DRAW_SHEET_WORDS = {
  title: "Draw sheet",
  hint: "Who is on each table, who is waiting, the bye and everyone's lives, as text to post by the counter or print.",
  how: "It goes out as plain text: on an iPhone, pick Print in the share sheet; on Android, send it to an app that prints, or email it to yourself. Only names and lives, nothing private.",
  button: "Share draw sheet",
  see: "See the sheet",
  hide: "Hide the sheet",
  copied: "Draw sheet copied.",
  failed: "Couldn't open the share sheet on this phone. Tap See the sheet and copy it from there.",
} as const;

export type SheetOutcome = "shared" | "copied" | "dismissed" | "failed";
/** The phone's share sheet (React Native's Share), or the browser's share or clipboard in the web build. */
export type ShareText = (content: { title: string; message: string }) => Promise<SheetOutcome>;

/** What goes to the share sheet: the title and the whole sheet as the message, no link. */
export function drawSheetContent(t: Tournament): { title: string; message: string } {
  return { title: drawSheetTitle(t), message: drawSheetText(t) };
}

/** The note under the button after a share: none when it went or was closed. */
export function sheetNote(outcome: SheetOutcome): string | null {
  if (outcome === "copied") return DRAW_SHEET_WORDS.copied;
  if (outcome === "failed") return DRAW_SHEET_WORDS.failed;
  return null;
}

/** Shares the sheet made from the copy as it is now, and answers the note to show. */
export async function shareDrawSheet(t: Tournament, share: ShareText): Promise<string | null> {
  let outcome: SheetOutcome;
  try {
    outcome = await share(drawSheetContent(t));
  } catch {
    outcome = "failed";
  }
  return sheetNote(outcome);
}
