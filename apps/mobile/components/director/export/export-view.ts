// DMS6 results export, without React: the games list and standings as CSV files and a summary
// for a group chat, made on this phone from the director's own copy with
// @runout/domain/director/results-export (moved there from the web in this slice), and handed to
// the share sheet. Fargo IDs come from the sign-up list, read once with the director key; no
// phone, email, payment, money amount, seed or key is ever in a file. The words are the web's
// (apps/events/components/results.tsx ResultsPanel), with "Share" for "Download" since a phone
// shares a file instead of saving it. Pure and plain .ts so Node tests load it: the share sheet
// and the sign-up read come in as ports.
// Contract: apps/mobile/tests/dms6-contract.md, "components/director/export/export-view.ts".
// DMS6 test-first stub: the Builder fills these in.

import type { ServerSignupList } from "@runout/api/client";
import type { Tournament } from "@runout/domain/engine";

const notBuilt = (name: string): never => {
  throw new Error(`DMS6: ${name} is not built yet`);
};

/** The sign-up list read (signupsFromServer from @runout/api/client in the app). */
export type SignupsReader = (request: { id: string; key: string }) => Promise<ServerSignupList>;

/** As the web's panel: "none" when no player came from a sign-up (nothing is read). */
export type FargoIds = { status: "none" | "loading" | "ready" | "failed"; ids: Map<string, string> };

/** Whether any player came from a sign-up, so the games list waits for their Fargo IDs. */
export function needsFargoIds(t: Tournament): boolean {
  void t;
  return notBuilt("needsFargoIds");
}

/** Reads the sign-up list once and keeps only the Fargo IDs (fargoIdsFrom). Any answer but a list is "failed". */
export async function loadFargoIds(read: SignupsReader, t: Tournament, key: string): Promise<FargoIds> {
  void read;
  void t;
  void key;
  return notBuilt("loadFargoIds");
}

export type ExportFile = { kind: "games" | "standings"; name: string; text: string; mime: "text/csv" };

/** exportFileName and csvFile(gameRows or standingRows). */
export function exportFile(t: Tournament, kind: "games" | "standings", ids: Map<string, string>): ExportFile {
  void t;
  void kind;
  void ids;
  return notBuilt("exportFile");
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
  void t;
  void fargo;
  return notBuilt("exportView");
}

/** The share sheet (expo-file-system + expo-sharing in the app; see the contract's open question on expo-sharing). */
export type FileSharer = {
  shareFile(file: ExportFile): Promise<"shared" | "dismissed" | "failed">;
  shareText(text: string): Promise<"shared" | "dismissed" | "failed">;
};

/** What the screen says when the share sheet couldn't open. */
export const SHARE_FAILED = "";

/** Hands a file (or the summary text) to the share sheet. Null when it opened, or was dismissed; SHARE_FAILED when it couldn't open. */
export async function shareExport(sharer: FileSharer, what: ExportFile | { summary: string }): Promise<string | null> {
  void sharer;
  void what;
  return notBuilt("shareExport");
}
