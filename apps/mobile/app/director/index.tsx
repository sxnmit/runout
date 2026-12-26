// Events I run on this phone, and the "Open a director link" paste field. Opening a link checks
// its key with the server before anything is kept (lib/director/events-here.ts); the key goes
// to the secure store and never into a route.
import type { SaveState } from "@runout/domain/director/save-state";
import { Link, router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { EventRow } from "@/components/director/event-row";
import { forgetLine, waitingLine } from "@/components/director/manage/left-line";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { director } from "@/lib/director/device";
import { directorPath, openDirectorLink, removeFromDevice } from "@/lib/director/events-here";
import type { DirectorRow } from "@/lib/director/store";

export default function DirectorEvents() {
  const { store, sync, server } = director();
  const [rows, setRows] = useState<DirectorRow[] | null>(null);
  const [states, setStates] = useState<Record<string, SaveState>>({});
  const [link, setLink] = useState("");
  const [opening, setOpening] = useState(false);
  // DMS6: the line after a delete or remove on the manage screen, shown once.
  const [message, setMessage] = useState<string | null>(waitingLine);
  useEffect(() => forgetLine(), []);

  const reload = useCallback(async () => {
    const list = await store.list();
    setRows(list);
    setStates(Object.fromEntries(list.map((r) => [r.id, r.unsent && sync.state(r.id).status === "saved" ? { status: "offline", message: null } : sync.state(r.id)])));
  }, [store, sync]);

  // Back on this screen: read the list again (a tab may have changed an event).
  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );

  // Unsent saves go on open, then the list shows where each stands.
  useEffect(() => {
    const stop = sync.subscribe(() => void reload());
    void sync.flushAll().then(reload);
    return stop;
  }, [sync, reload]);

  const open = async () => {
    if (opening) return;
    setOpening(true);
    setMessage(null);
    const result = await openDirectorLink({ store, server }, link);
    setOpening(false);
    if (!result.ok) return setMessage(result.message);
    setLink("");
    await reload();
    router.push(directorPath(result.eventId, result.kind));
  };

  const remove = async (id: string) => {
    setMessage(await removeFromDevice({ store }, id));
    await reload();
  };

  return (
    <Screen>
      <View className="gap-1">
        <Text variant="h1">Events I run</Text>
        <Text variant="muted">Events you can run from this phone. Changes save here first and go online as soon as there is a connection.</Text>
      </View>

      {/* DMS2: create a new lives event. DMS7: a team event is made beside it. */}
      <Button size="lg" onPress={() => router.push("/director/new")}>
        <Text>New event</Text>
      </Button>
      <Link href="/director/team/new" asChild>
        <Button variant="outline" className="self-start">
          <Text>New team event</Text>
        </Button>
      </Link>

      <Card>
        <CardHeader>
          <CardTitle>Open a director link</CardTitle>
          <CardDescription>Paste the director link you were given. Anyone with it can run the event, so keep it private.</CardDescription>
        </CardHeader>
        <CardContent className="gap-3">
          <Input
            value={link}
            onChangeText={setLink}
            placeholder="Paste the director link"
            aria-label="Director link"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            keyboardType="url"
            onSubmitEditing={open}
            returnKeyType="go"
          />
          <Button onPress={open} disabled={opening || link.trim() === ""}>
            <Text>{opening ? "Checking the link" : "Open"}</Text>
          </Button>
        </CardContent>
      </Card>

      {message ? (
        <Text role="status" aria-live="polite" className="text-small">
          {message}
        </Text>
      ) : null}

      {/* R5: a hall's owner or manager answers rankings appeals (signed in). */}
      <Card>
        <CardHeader>
          <CardTitle>Appeals and corrections</CardTitle>
          <CardDescription>Run a hall? Answer players&apos; appeals on rated results: uphold one to correct the result, or reject it with a note.</CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="outline" className="self-start" onPress={() => router.push("/rankings/desk")}>
            <Text>Open the appeals desk</Text>
          </Button>
        </CardContent>
      </Card>

      <View className="gap-3">
        <Text variant="h2">On this phone</Text>
        {rows === null ? (
          <Text variant="muted">Reading this phone&apos;s events</Text>
        ) : rows.length === 0 ? (
          <Text variant="muted">No events on this phone yet. Tap New event to make one, or open a director link to run one made elsewhere.</Text>
        ) : (
          rows.map((row) => (
            <EventRow
              key={row.id}
              row={row}
              save={states[row.id] ?? { status: "saved", message: null }}
              onOpen={() => router.push(directorPath(row.id, row.kind))}
              onRemove={() => void remove(row.id)}
            />
          ))
        )}
      </View>
    </Screen>
  );
}
