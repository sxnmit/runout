// The event shell: the event's name, the save-state chip, Undo and the tab bar (DIRECTOR_TABS),
// above the tab that is open. useDirectorEvent opens the event once here and the tabs read it
// through components/director/event-context.tsx.
import type { Stored } from "@runout/domain/director/save-state";
import { Link, Redirect, Slot, router, useLocalSearchParams, usePathname } from "expo-router";
import { Share2, Undo2 } from "lucide-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { DirectorEventProvider } from "@/components/director/event-context";
import { SaveStateChip } from "@/components/director/save-state";
import { LeftRunningBanner } from "@/components/director/finish/left-running-banner";
import { CancelledBanner } from "@/components/director/manage/cancelled-banner";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { directorPath } from "@/lib/director/events-here";
import { DIRECTOR_TABS } from "@/lib/director/tabs";
import { undoNote, undoNoteShown, type UndoNote } from "@/lib/director/undo-note";
import { useDirectorEvent } from "@/lib/director/use-director-event";
import { cn } from "@/lib/utils";

export default function DirectorEventLayout() {
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  const event = useDirectorEvent<Stored>(id);
  const pathname = usePathname();
  const [note, setNote] = useState<UndoNote | null>(null);

  if (event.status === "loading") {
    return (
      <Screen>
        <Text variant="muted" aria-live="polite">
          Opening the event
        </Text>
      </Screen>
    );
  }
  if (event.status === "missing" || !event.saved) {
    return (
      <Screen>
        <Text variant="h1">Not on this phone</Text>
        <Text variant="muted">This event isn&apos;t kept on this phone. Open its director link to add it.</Text>
        <Link href="/director" asChild>
          <Button variant="outline" className="self-start">
            <Text>Events I run on this phone</Text>
          </Button>
        </Link>
      </Screen>
    );
  }

  const t = event.saved.t;
  // A team event has its own screens (DMS7), whichever link or list row opened it.
  if (t.kind === "team") return <Redirect href={directorPath(id, "team")} />;
  const base = `/director/${encodeURIComponent(id)}`;
  const undo = async () => {
    const undid = await event.undo();
    setNote(undoNote(undid, Date.now()));
  };
  // Says what Undo did, and goes once anything changes after it (QA F3).
  const noteLine = undoNoteShown(note, t);

  return (
    <View className="flex-1 bg-background">
      <View className="gap-3 border-b border-border px-4 pb-3 pt-4">
        <Text variant="h1" numberOfLines={2}>
          {t.name || "Untitled event"}
        </Text>
        <View className="flex-row items-start justify-between gap-3">
          <SaveStateChip state={event.save} />
          <View className="flex-row gap-2">
            {/* DMS2: the event's links and QR codes. Team events redirect to their own screens above (DMS7). */}
            <Button variant="outline" size="sm" onPress={() => router.push(`${base}/share`)} aria-label="Share this event's links">
              <Icon as={Share2} size={18} />
              <Text>Share</Text>
            </Button>
            <Link href={`${base}/manage`} asChild>
              <Button variant="outline" size="sm" aria-label="This event: cancel, end early, remove, delete or share results">
                <Text>This event</Text>
              </Button>
            </Link>
            <Button variant="outline" size="sm" disabled={!event.canUndo} onPress={undo} aria-label="Undo the last change">
              <Icon as={Undo2} size={18} />
              <Text>Undo</Text>
            </Button>
          </View>
        </View>
        {noteLine ? (
          <Text variant="caption" aria-live="polite">
            {noteLine}
          </Text>
        ) : null}
        {/* The live view's tab look: a raised track, the open tab a card-coloured pill in ink with a short
            yellow bar under its name. No filled yellow, so the screen's main button stays its one yellow. */}
        <View role="tablist" className="flex-row gap-1 rounded-control bg-raised p-1">
          {DIRECTOR_TABS.map((tab) => {
            const open = pathname.endsWith(`/${tab.name}`);
            return (
              <Pressable
                key={tab.name}
                role="tab"
                aria-selected={open}
                accessibilityState={{ selected: open }}
                onPress={() => {
                  setNote(null);
                  if (!open) router.replace(`${base}/${tab.name}`);
                }}
                className={cn("min-h-11 flex-1 items-center justify-center rounded-control px-1", open ? "bg-card" : "active:bg-card")}
              >
                <Text className={cn("text-small", open ? "font-bold text-foreground" : "font-medium text-muted-foreground")} numberOfLines={1}>
                  {tab.label}
                </Text>
                <View className={cn("absolute bottom-1 h-0.5 w-6 rounded-full", open ? "bg-primary" : "bg-transparent")} aria-hidden />
              </Pressable>
            );
          })}
        </View>
      </View>
      <DirectorEventProvider value={event}>
        <CancelledBanner reopen={!pathname.endsWith("/manage")} />
        <LeftRunningBanner key={id} id={id} />
        <Slot />
      </DirectorEventProvider>
    </View>
  );
}
