// POS2 (tests/pos2-contract.md): one tab. Its table time so far, open and ended, with the
// running total from the server's snapshot, and a rename. Closing a tab comes with checkout
// (POS4): the button is shown and off.
import type { FloorTabReply } from "@runout/api/venue-floor-contract";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { VenueGate } from "@/components/venue/venue-gate";
import type { ApiCall } from "@/lib/api";
import { canAct, freshnessLine } from "@/lib/venue/actions";
import { tabView } from "@/lib/venue/floor-view";
import { floorClient, phoneUses12Hours, useFloor, useNowMs } from "@/lib/venue/use-floor";

type Read = { call: ApiCall<FloorTabReply>; receivedAtMs: number };

/** The phone's own zone, for a tab read before any floor (times then read on this phone's clock). */
const phoneZone = () => {
  try {
    return new Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};

function Tab({ venueId, tabId }: { venueId: string; tabId: string }) {
  const floor = useFloor(venueId);
  const nowMs = useNowMs();
  const [read, setRead] = useState<Read | null>(null);
  const [good, setGood] = useState<Read | null>(null);
  const [label, setLabel] = useState<string | null>(null);
  const floorAsOf = floor.snapshot.received?.reply.asOf ?? null;

  // Read the tab when the screen opens and again each time the floor answers (every 5 s).
  useEffect(() => {
    const stop = new AbortController();
    floorClient.tab(venueId, tabId, stop.signal).then((call) => {
      if (stop.signal.aborted || (!call.ok && call.code === "cancelled")) return;
      const got = { call, receivedAtMs: Date.now() };
      setRead(got);
      if (call.ok) setGood(got);
    });
    return () => stop.abort();
  }, [venueId, tabId, floorAsOf]);

  const { snapshot, action } = floor;
  const hour12 = phoneUses12Hours();
  const enabled = canAct(snapshot, action.busy);
  const line = freshnessLine(snapshot, hour12);
  const failed = read && !read.call.ok ? read.call : null;
  // A tab this account can't see any more leaves the screen; other failures keep the last read.
  const gone = failed && (failed.code === "not-found" || failed.code === "not-signed-in") ? failed : null;
  const shown = !gone && good?.call.ok ? { data: good.call.data, receivedAtMs: good.receivedAtMs } : null;
  const view = shown
    ? tabView({
        tab: shown.data.tab,
        tables: snapshot.received?.reply.tables ?? [],
        timezone: snapshot.received?.reply.timezone ?? shown.data.tab.tableTimes[0]?.timezone ?? phoneZone(),
        asOf: shown.data.asOf,
        receivedAtMs: shown.receivedAtMs,
        phoneNowMs: nowMs,
        hour12,
      })
    : null;

  const rename = async () => {
    if (label === null) return;
    const got = await floor.actions.renameTab(tabId, label);
    if (got.ok) setLabel(null);
  };

  return (
    <Screen>
      <Text variant="h1">{view ? view.label : "Tab"}</Text>
      {line && (
        <Text variant="muted" aria-live="polite">
          {line}
        </Text>
      )}
      <Text variant="small" aria-live="polite" accessibilityLiveRegion="polite" className="text-muted-foreground">
        {action.busy ? "Sending" : (action.note ?? "")}
      </Text>
      {!view && <Text variant="muted">{gone ? gone.message : failed ? failed.message : "Loading the tab"}</Text>}
      {view && (
        <>
          {failed && <Text variant="muted">{failed.message}</Text>}
          <Card>
            <CardHeader>
              <CardTitle>{view.closed ? "Closed" : "Table time so far"}</CardTitle>
              <Text variant="h2">{view.amount}</Text>
            </CardHeader>
            {view.lines.length === 0 && (
              <CardContent>
                <Text variant="muted">No table time on this tab yet. Start a table from the floor and pick this tab.</Text>
              </CardContent>
            )}
            {view.lines.map((l) => (
              <CardContent key={l.tableTimeId} className="gap-1">
                <View className="flex-row justify-between gap-2">
                  <Text variant="label">{l.running ? `${l.tableTitle}, playing` : l.tableTitle}</Text>
                  <Text>{l.amount}</Text>
                </View>
                <Text variant="caption">{`${l.startedText} to ${l.endedText ?? "now"}, ${l.elapsed} at ${l.rate}`}</Text>
              </CardContent>
            ))}
          </Card>
          {!view.closed && (
            <Card>
              <CardHeader>
                <CardTitle>Rename the tab</CardTitle>
              </CardHeader>
              <CardContent className="gap-3">
                <Input accessibilityLabel="Tab name" value={label ?? view.label} onChangeText={setLabel} onSubmitEditing={rename} returnKeyType="done" maxLength={200} />
                <Button variant="outline" disabled={!enabled || label === null || label.trim() === view.label} onPress={rename}>
                  <Text>Rename</Text>
                </Button>
              </CardContent>
            </Card>
          )}
          <View className="gap-2">
            <Button disabled={!view.closeTab.enabled} aria-disabled={!view.closeTab.enabled}>
              <Text>Close tab</Text>
            </Button>
            <Text variant="caption">{view.closeTab.note}</Text>
          </View>
        </>
      )}
    </Screen>
  );
}

export default function TabScreen() {
  const { venueId, tabId } = useLocalSearchParams<{ venueId: string; tabId: string }>();
  return <VenueGate>{venueId && tabId ? <Tab venueId={venueId} tabId={tabId} /> : null}</VenueGate>;
}
