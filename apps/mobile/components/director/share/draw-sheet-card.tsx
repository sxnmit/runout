// The draw sheet card on the director's share screen (app/director/[id]/share.tsx): one button
// that sends the current draw as plain text through the phone's share sheet, and the sheet itself
// to read or copy. The words and what is shared are in draw-sheet.ts; the text is made from the
// public copy only, at the moment of the tap.
import { drawSheetText } from "@runout/domain/director/draw-sheet";
import type { Tournament } from "@runout/domain/engine";
import { FileText } from "lucide-react-native";
import { useState } from "react";
import { Platform, Share, View } from "react-native";
import { DRAW_SHEET_WORDS, shareDrawSheet, type ShareText } from "@/components/director/share/draw-sheet";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";

type WebNavigator = { share?: (data: { title?: string; text?: string }) => Promise<void>; clipboard?: { writeText(text: string): Promise<void> } };

/** The phone's share sheet with the sheet as its message; in the web build, the browser's share or the clipboard. */
const shareText: ShareText = async ({ title, message }) => {
  if (Platform.OS === "web") {
    const nav = globalThis.navigator as WebNavigator | undefined;
    try {
      if (nav?.share) {
        await nav.share({ title, text: message });
        return "shared";
      }
      if (nav?.clipboard) {
        await nav.clipboard.writeText(message);
        return "copied";
      }
      return "failed";
    } catch (e) {
      return e instanceof Error && e.name === "AbortError" ? "dismissed" : "failed";
    }
  }
  const result = await Share.share({ title, message }, { dialogTitle: title, subject: title });
  return result.action === Share.dismissedAction ? "dismissed" : "shared";
};

export function DrawSheetCard({ t }: { t: Tournament }) {
  const [note, setNote] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{DRAW_SHEET_WORDS.title}</CardTitle>
        <CardDescription>{DRAW_SHEET_WORDS.hint}</CardDescription>
      </CardHeader>
      <CardContent className="gap-3">
        <Text variant="muted" className="text-small">
          {DRAW_SHEET_WORDS.how}
        </Text>
        <View className="flex-row flex-wrap gap-3">
          <Button onPress={async () => setNote(await shareDrawSheet(t, shareText))}>
            <Icon as={FileText} size={18} />
            <Text>{DRAW_SHEET_WORDS.button}</Text>
          </Button>
          <Button variant="outline" onPress={() => setOpen((o) => !o)} aria-expanded={open}>
            <Text>{open ? DRAW_SHEET_WORDS.hide : DRAW_SHEET_WORDS.see}</Text>
          </Button>
        </View>
        {note ? (
          <Text role="status" aria-live="polite" className="text-small">
            {note}
          </Text>
        ) : null}
        {open ? (
          <View className="rounded-md border border-border bg-secondary px-3 py-2">
            <Text className="text-small" selectable>
              {drawSheetText(t)}
            </Text>
          </View>
        ) : null}
      </CardContent>
    </Card>
  );
}
