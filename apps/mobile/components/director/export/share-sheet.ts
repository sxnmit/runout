// The app's FileSharer (components/director/export/export-view.ts): a results CSV is written to
// the app's cache folder with expo-file-system and handed to the phone's share sheet with
// expo-sharing, so the file itself goes to Mail, Drive, a chat and so on, on iOS and Android.
// The summary goes as text through React Native's own share sheet. On the web build the CSV is
// saved as a download, as the web director does, and the summary goes to the browser's share
// sheet or, with none, to the clipboard (QA F13). Nothing is sent anywhere by this file.
// Contract: apps/mobile/tests/dms6-contract.md, "components/director/export/export-view.ts".

import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { Platform, Share } from "react-native";
import type { ExportFile, FileSharer, ShareAnswer } from "./export-view";

type Answer = ShareAnswer;

/** The browser's share sheet and clipboard, in the web build only. */
type WebNavigator = { share?: (data: { text?: string }) => Promise<void>; clipboard?: { writeText(text: string): Promise<void> } };

/** The web build: save the file through a temporary link, as the web director's Download. */
function download(file: ExportFile): Answer {
  const doc = globalThis.document;
  if (!doc) return "failed";
  const url = URL.createObjectURL(new Blob([file.text], { type: `${file.mime};charset=utf-8` }));
  const a = doc.createElement("a");
  a.href = url;
  a.download = file.name;
  doc.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return "downloaded";
}

/** The web build's summary: the browser's share sheet, else the clipboard, as DMS2's share links do. */
async function shareTextOnWeb(text: string): Promise<Answer> {
  const nav = globalThis.navigator as WebNavigator | undefined;
  if (nav?.share) {
    try {
      await nav.share({ text });
      return "shared";
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return "dismissed";
    }
  }
  if (!nav?.clipboard) return "failed";
  try {
    await nav.clipboard.writeText(text);
    return "copied";
  } catch {
    return "failed";
  }
}

async function shareFile(file: ExportFile): Promise<Answer> {
  if (Platform.OS === "web") return download(file);
  if (!(await Sharing.isAvailableAsync())) return "failed";
  const folder = new Directory(Paths.cache, "runout-results");
  if (!folder.exists) folder.create({ intermediates: true, idempotent: true });
  const out = new File(folder, file.name);
  await out.write(file.text);
  // The share sheet gives no answer for a dismiss on either system, so an opened sheet is "shared".
  await Sharing.shareAsync(out.uri, { mimeType: file.mime, dialogTitle: file.name, UTI: "public.comma-separated-values-text" });
  return "shared";
}

async function shareText(text: string): Promise<Answer> {
  if (Platform.OS === "web") return shareTextOnWeb(text);
  const result = await Share.share({ message: text });
  return result.action === Share.dismissedAction ? "dismissed" : "shared";
}

export const shareSheet: FileSharer = { shareFile, shareText };
