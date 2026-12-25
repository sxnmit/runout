// DMS7 team event shell: the web team director's head (name, Registration or Cancelled, spots
// held and money in), the save-state chip, Undo and the tab bar (Teams, Sign-ups, Money, Settings),
// above the tab that is open. useDirectorEvent opens the event once here, on DMS1's store and save
// path, and the tabs read it through components/director/event-context.tsx. A lives event that
// lands here goes to the lives screens. DMS8: the team requests are polled once here
// (useTeamSignups), so the Sign-ups tab's count stays current on every tab, and shared with the tabs
// through TeamSignupsProvider.
// Contracts: apps/mobile/tests/dms7-contract.md, dms8-contract.md.
import type { Stored } from "@runout/domain/director/save-state";
import { Link, Redirect, Slot, router, useLocalSearchParams, usePathname } from "expo-router";
import { Undo2 } from "lucide-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { DirectorEventProvider } from "@/components/director/event-context";
import { CancelledBanner } from "@/components/director/manage/cancelled-banner";
import { SaveStateChip } from "@/components/director/save-state";
import { TeamSignupsProvider } from "@/components/director/team/team-signups-context";
import { isTeamEvent, teamHeader, teamTabs } from "@/components/director/team/team-view";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { directorPath } from "@/lib/director/events-here";
import { askingCount, teamSignupsKey } from "@/lib/director/team-signups";
import { useDirectorEvent } from "@/lib/director/use-director-event";
import { useTeamSignups } from "@/lib/director/use-team-signups";
import { cn } from "@/lib/utils";

export default function TeamEventLayout() {
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  const event = useDirectorEvent<Stored>(id);
  const pathname = usePathname();
  const [note, setNote] = useState<string | null>(null);
  // Only a team event's key reads team requests: a lives event that lands here is sent on below.
  // A new event's key reads them only once its first save lands (teamSignupsKey); the sync's
  // listener rereads the copy then, so the reads start with no reload.
  const teamKey = event.saved && isTeamEvent(event.saved.t) ? teamSignupsKey(event.saved) : null;
  const signups = useTeamSignups(id, teamKey);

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
  // A lives tournament has its own screens, whichever link or list row opened it.
  if (!isTeamEvent(t)) return <Redirect href={directorPath(id)} />;

  const head = teamHeader(t);
  const base = directorPath(id, "team");
  const undo = async () => setNote((await event.undo()) ? "Undone" : null);

  return (
    <View className="flex-1 bg-background">
      <View className="gap-3 border-b border-border px-4 pb-3 pt-4">
        <View className="gap-0.5">
          <Text variant="caption" numberOfLines={1}>
            {t.name}
            {t.date ? ` · ${t.date}` : ""}
          </Text>
          <Text variant="h1">{head.heading}</Text>
          <View className="flex-row gap-4">
            <Text variant="small">{head.spotsLine}</Text>
            <Text variant="small">{head.collectedLine}</Text>
          </View>
        </View>
        <View className="flex-row items-start justify-between gap-3">
          <SaveStateChip state={event.save} />
          <Button variant="outline" size="sm" disabled={!event.canUndo} onPress={undo} aria-label="Undo the last change">
            <Icon as={Undo2} size={18} />
            <Text>Undo</Text>
          </Button>
        </View>
        {note ? (
          <Text variant="caption" aria-live="polite">
            {note}
          </Text>
        ) : null}
        <View role="tablist" className="flex-row rounded-control border border-border bg-card p-1">
          {teamTabs(t, askingCount(signups.state.admin)).map((tab) => {
            const open = pathname.endsWith(`/${tab.name}`);
            return (
              <Pressable
                key={tab.name}
                role="tab"
                aria-selected={open}
                onPress={() => {
                  setNote(null);
                  if (!open) router.replace(`${base}/${tab.name}`);
                }}
                className={cn("min-h-11 flex-1 items-center justify-center rounded-control px-1", open && "bg-primary")}
              >
                <Text className={cn("text-small font-semibold", open ? "text-primary-foreground" : "text-muted-foreground")} numberOfLines={1}>
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      <DirectorEventProvider value={event}>
        <TeamSignupsProvider value={signups}>
          <CancelledBanner />
          <Slot />
        </TeamSignupsProvider>
      </DirectorEventProvider>
    </View>
  );
}
