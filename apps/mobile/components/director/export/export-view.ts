// DMS6 results export, without React: the games list and standings as CSV files and a summary
// for a group chat, made on this phone from the director's own copy with
// @runout/domain/director/results-export (moved there from the web in this slice), and handed to
// the share sheet. Fargo IDs come from the sign-up list, read once with the director key; no
// phone, email, payment, money amount, seed or key is ever in a file. The words are the web's
// (apps/events/components/results.tsx ResultsPanel), with "Share" for "Download" since a phone
// shares a file instead of saving it. Pure and plain .ts so Node tests load it: the share sheet
// and the sign-up read come in as ports.
// Contract: apps/mobile/tests/dms6-contract.md, "components/director/export/export-view.ts".

import type { ServerSignupList } from "@runout/api/client";
import { csvFile, exportFileName, fargoIdsFrom, gameRows, standingRows, summaryText } from "@runout/domain/director/results-export";
import type { Tournament } from "@runout/domain/engine";

/** The sign-up list read (lib/director/signup-server.ts's list in the app). */
export type SignupsReader = (request: { id: string; key: string }) => Promise<ServerSignupList>;

/** As the web's panel: "none" when no player came from a sign-up (nothing is read). */
export type FargoIds = { status: "none" | "loading" | "ready" | "failed"; ids: Map<string, string> };

/** Whether any player came from a sign-up, so the games list waits for their Fargo IDs. */
export function needsFargoIds(t: Tournament): boolean {
  return t.players.some((p) => p.registrationId);
}

/** Reads the sign-up list once and keeps only the Fargo IDs (fargoIdsFrom). Any answer but a list is "failed". */
export async function loadFargoIds(read: SignupsReader, t: Tournament, key: string): Promise<FargoIds> {
  if (!needsFargoIds(t)) return { status: "none", ids: new Map() };
  const result = await read({ id: t.id, key });
  return result.status === "list" ? { status: "ready", ids: fargoIdsFrom(result.list.registrations) } : { status: "failed", ids: new Map() };
}

export type ExportFile = { kind: "games" | "standings"; name: string; text: string; mime: "text/csv" };

/** exportFileName and csvFile(gameRows or standingRows). */
export function exportFile(t: Tournament, kind: "games" | "standings", ids: Map<string, string>): ExportFile {
  const rows = kind === "games" ? gameRows(t, ids) : standingRows(t);
  return { kind, name: exportFileName(t, kind), text: csvFile(rows), mime: "text/csv" };
}

export type ExportView = {
  title: string;
  note: string;
  /** "Share games list (CSV)", or the web's "Getting Fargo IDs from sign-ups" while loading. */
  gamesButton: string;
  /** False while the Fargo IDs are on their way, as the web disables its button. */
  gamesReady: boolean;
  /** "N games so far, in the order played." plus the failed sentence. */
  playedLine: string;
  standingsButton: string;
  summaryButton: string;
  /** summaryText(t). */
  summary: string;
};

/** Null in setup, as the web's panel. */
export function exportView(t: Tournament, fargo: FargoIds): ExportView | null {
  if (t.status === "setup") return null;
  const played = gameRows(t, fargo.ids).length - 1;
  const loading = fargo.status === "loading";
  return {
    title: "Results",
    note: "Files are made on this device from your copy. No phone numbers, emails or payments are in them.",
    gamesButton: loading ? "Getting Fargo IDs from sign-ups" : "Share games list (CSV)",
    gamesReady: !loading,
    playedLine: `${played === 1 ? "1 game" : `${played} games`} so far, in the order played.${
      fargo.status === "failed" ? " Sign-ups did not load, so Fargo IDs are blank. Reopen this screen to try again." : ""
    }`,
    standingsButton: "Share standings (CSV)",
    summaryButton: "Share summary",
    summary: summaryText(t),
  };
}

/**
 * What handing something to the share sheet came to. "copied": no share sheet (a browser without
 * one), so the summary went to the clipboard instead. "downloaded": the web build saved the CSV
 * as a download.
 */
export type ShareAnswer = "shared" | "dismissed" | "failed" | "copied" | "downloaded";

/** The share sheet (expo-file-system + expo-sharing in the app; see the contract's open question on expo-sharing). */
export type FileSharer = {
  shareFile(file: ExportFile): Promise<ShareAnswer>;
  shareText(text: string): Promise<ShareAnswer>;
};

/** What the screen says when the share sheet couldn't open. */
export const SHARE_FAILED = "Couldn't open the share sheet on this phone. Try again.";

/** What the screen says when the summary went to the clipboard because there was no share sheet (QA F13). */
export const SUMMARY_COPIED = "Summary copied. Paste it into a message or post.";

/** What the screen says once the web build saved a CSV as a download (QA F13). */
export const downloadedLine = (name: string) => `Saved ${name} to your downloads.`;

/**
 * Hands a file (or the summary text) to the share sheet. Null when it opened, or was dismissed;
 * SHARE_FAILED when it couldn't open; a confirmation when the summary was copied instead or the
 * CSV was saved as a download, so the tap never ends with nothing on screen.
 */
export async function shareExport(sharer: FileSharer, what: ExportFile | { summary: string }): Promise<string | null> {
  let answer: ShareAnswer;
  try {
    answer = "summary" in what ? await sharer.shareText(what.summary) : await sharer.shareFile(what);
  } catch {
    answer = "failed";
  }
  if (answer === "failed") return SHARE_FAILED;
  if (answer === "copied") return SUMMARY_COPIED;
  if (answer === "downloaded") return downloadedLine("summary" in what ? "the summary" : what.name);
  return null;
}
