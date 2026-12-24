// /drills/data: the player's own copy of their practice, and deleting all of it (X4).
// Export hands a JSON file to the phone's share sheet (a download on the web build).
// Deleting everything asks for the word DELETE, so a stray tap can't do it.
import { useState } from "react";
import { Platform, Share, View } from "react-native";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { Field, Notice, SignInCard, practice } from "@/components/drills/parts";
import { DELETE_WORD, deleteConfirmed, exportFile, forgotLine } from "@/components/drills/logic";
import { useSession } from "@/lib/use-session";

type Note = { tone: "quiet" | "danger" | "ok"; text: string } | null;

// The web build's download: a link to the file, clicked once. Typed by hand, as the app's
// TypeScript setup has no browser types.
type WebDocument = { createElement(tag: "a"): { href: string; download: string; click(): void }; body: { append(n: unknown): void; removeChild(n: unknown): void } };
type WebUrl = { createObjectURL(b: Blob): string; revokeObjectURL(u: string): void };

async function saveFile(name: string, text: string): Promise<void> {
  if (Platform.OS === "web") {
    const doc = (globalThis as { document?: WebDocument }).document;
    const url = (globalThis as unknown as { URL: WebUrl }).URL;
    if (!doc) throw new Error("no document");
    const href = url.createObjectURL(new Blob([text], { type: "application/json" }));
    const a = doc.createElement("a");
    a.href = href;
    a.download = name;
    doc.body.append(a);
    a.click();
    doc.body.removeChild(a);
    url.revokeObjectURL(href);
    return;
  }
  await Share.share({ title: name, message: text });
}

export default function PracticeDataScreen() {
  const session = useSession();
  const [note, setNote] = useState<Note>(null);
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState("");

  if (session.status !== "in")
    return (
      <Screen>
        <Text variant="h1">Your practice data</Text>
        {session.status === "loading" ? <Text variant="muted">Checking your sign-in</Text> : <SignInCard what="export or delete your practice" />}
      </Screen>
    );

  const exportAll = async () => {
    setBusy(true);
    const r = await practice.exportAll();
    if (!r.ok) {
      setBusy(false);
      return setNote({ tone: "danger", text: r.message });
    }
    const file = exportFile(r.data);
    try {
      await saveFile(file.name, file.text);
      setNote({ tone: "ok", text: `Exported ${r.data.drills.length} drills and ${r.data.sessions.length} sessions as ${file.name}.` });
    } catch {
      setNote({ tone: "danger", text: "Couldn't hand the file to this phone. Try again." });
    }
    setBusy(false);
  };

  const forget = async () => {
    setBusy(true);
    const r = await practice.forgetAll();
    setBusy(false);
    setTyped("");
    setNote(r.ok ? { tone: "ok", text: forgotLine(r.data) } : { tone: "danger", text: r.message });
  };

  return (
    <Screen>
      <Text variant="h1">Your practice data</Text>
      {note ? <Notice tone={note.tone}>{note.text}</Notice> : null}
      <Card>
        <CardHeader>
          <CardTitle>Export</CardTitle>
          <CardDescription>A file with every drill you wrote, its share link, and every session and score you logged.</CardDescription>
        </CardHeader>
        <CardFooter>
          <Button onPress={() => void exportAll()} disabled={busy}>
            <Text>Export my practice</Text>
          </Button>
        </CardFooter>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Delete all my practice</CardTitle>
          <CardDescription>Deletes your own drills, their share links, and every session and score. Built-in drills and your account stay. This can't be undone.</CardDescription>
        </CardHeader>
        <CardContent className="gap-2">
          <Field label={`Type ${DELETE_WORD} to confirm`} value={typed} onChangeText={setTyped} autoCapitalize="characters" autoCorrect={false} />
        </CardContent>
        <CardFooter>
          <View className="flex-row">
            <Button variant="destructive" onPress={() => void forget()} disabled={busy || !deleteConfirmed(typed)}>
              <Text>Delete all my practice</Text>
            </Button>
          </View>
        </CardFooter>
      </Card>
    </Screen>
  );
}
