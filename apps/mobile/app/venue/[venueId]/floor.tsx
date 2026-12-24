// POS2 (tests/pos2-contract.md): one venue's floor for its staff. Every table with its clock
// and running total, start, stop and move table time, open a walk-up tab, and the open tabs.
// Money on screen only ever comes from the server's snapshot (floorView); clocks tick once a
// second from the last answer. Offline, the last floor stays with "Offline, last updated" and
// every button is off: nothing is queued.
import type { FloorReply } from "@runout/api/venue-floor-contract";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { VenueGate } from "@/components/venue/venue-gate";
import { canAct, freshnessLine } from "@/lib/venue/actions";
import { closedLine } from "@/lib/venue/closed";
import { floorView, freeTables, type FloorView, type TableRow } from "@/lib/venue/floor-view";
import { rateText } from "@/lib/venue/format";
import { phoneUses12Hours, useFloor, useNowMs, type UseFloor } from "@/lib/venue/use-floor";

const STATUS_WORDS: Record<TableRow["status"], string> = { free: "Free", playing: "Playing", inactive: "Turned off", maintenance: "Maintenance" };

type Panel = { tableId: string; mode: "start" | "stop" | "move" } | null;

function StartForm({ row, view, floor, enabled, onDone }: { row: TableRow; view: FloorView; floor: UseFloor; enabled: boolean; onDone: () => void }) {
  const [rateId, setRateId] = useState<string | null>(view.rates[0]?.rateId ?? null);
  const [label, setLabel] = useState("");
  const [tabId, setTabId] = useState<string | null>(null);
  const start = async () => {
    if (!rateId) return;
    const got = await floor.actions.start({ tableId: row.tableId, rateId, label, tabId });
    if (got.ok) onDone();
  };
  return (
    <CardContent className="gap-3">
      <Text variant="label">Rate</Text>
      <View className="flex-row flex-wrap gap-2" role="radiogroup" aria-label="Rate">
        {view.rates.map((rate) => (
          <Button
            key={rate.rateId}
            size="sm"
            variant={rate.rateId === rateId ? "default" : "outline"}
            role="radio"
            aria-checked={rate.rateId === rateId}
            onPress={() => setRateId(rate.rateId)}
          >
            <Text>{`${rate.label} ${rateText(rate.hourlyCents, rate.peakHourlyCents, rate.currency)}`}</Text>
          </Button>
        ))}
      </View>
      <Input accessibilityLabel="Player name (optional)" placeholder="Player name (optional)" value={label} onChangeText={setLabel} maxLength={200} />
      <Text variant="label">Tab</Text>
      <View className="flex-row flex-wrap gap-2" role="radiogroup" aria-label="Tab">
        <Button size="sm" variant={tabId === null ? "default" : "outline"} role="radio" aria-checked={tabId === null} onPress={() => setTabId(null)}>
          <Text>New tab</Text>
        </Button>
        {view.tabs.map((t) => (
          <Button key={t.tabId} size="sm" variant={t.tabId === tabId ? "default" : "outline"} role="radio" aria-checked={t.tabId === tabId} onPress={() => setTabId(t.tabId)}>
            <Text>{t.label}</Text>
          </Button>
        ))}
      </View>
      <Button disabled={!enabled || !rateId} onPress={start}>
        <Text>{`Start ${row.title}`}</Text>
      </Button>
    </CardContent>
  );
}

function TableCard({ row, view, reply, floor, enabled, panel, setPanel }: { row: TableRow; view: FloorView; reply: FloorReply; floor: UseFloor; enabled: boolean; panel: Panel; setPanel: (p: Panel) => void }) {
  const open = panel?.tableId === row.tableId ? panel.mode : null;
  const toggle = (mode: "start" | "stop" | "move") => setPanel(open === mode ? null : { tableId: row.tableId, mode });
  const stop = async () => {
    if (!row.tableTimeId) return;
    const got = await floor.actions.end(row.tableTimeId);
    if (got.ok) setPanel(null);
  };
  const moveTo = async (tableId: string) => {
    if (!row.tableTimeId) return;
    const got = await floor.actions.move(row.tableTimeId, tableId);
    if (got.ok) setPanel(null);
  };
  return (
    <Card>
      <CardHeader>
        <View className="flex-row items-center justify-between gap-2">
          <CardTitle>{row.title}</CardTitle>
          <Text variant="label" className={row.status === "playing" ? "text-primary" : "text-muted-foreground"}>
            {STATUS_WORDS[row.status]}
          </Text>
        </View>
        {row.status === "playing" && (
          <>
            {row.playerLabel && <CardDescription>{row.playerLabel}</CardDescription>}
            {row.tabLabel && <CardDescription>{`Tab: ${row.tabLabel}`}</CardDescription>}
            {row.startedText && <CardDescription>{row.startedText}</CardDescription>}
            {row.elapsed && row.amount && (
              <Text variant="h2" aria-label={`Played ${row.elapsed}, ${row.amount} so far`}>
                {`${row.elapsed}  ${row.amount}`}
              </Text>
            )}
          </>
        )}
      </CardHeader>
      {(row.canStart || row.canEnd || row.canMove) && (
        <CardFooter className="flex-wrap">
          {row.canStart && (
            <Button size="sm" variant={open === "start" ? "secondary" : "default"} disabled={!enabled} onPress={() => toggle("start")}>
              <Text>Start</Text>
            </Button>
          )}
          {row.canEnd && (
            <Button size="sm" variant={open === "stop" ? "secondary" : "outline"} disabled={!enabled} onPress={() => toggle("stop")}>
              <Text>Stop</Text>
            </Button>
          )}
          {row.canMove && (
            <Button size="sm" variant={open === "move" ? "secondary" : "outline"} disabled={!enabled} onPress={() => toggle("move")}>
              <Text>Move</Text>
            </Button>
          )}
        </CardFooter>
      )}
      {open === "start" && row.canStart && <StartForm row={row} view={view} floor={floor} enabled={enabled} onDone={() => setPanel(null)} />}
      {open === "stop" && row.canEnd && (
        <CardContent className="gap-3">
          <Text>{row.amount ? `Stop ${row.title} at about ${row.amount}? The tab stays open.` : `Stop ${row.title}? The tab stays open.`}</Text>
          <View className="flex-row gap-2">
            <Button variant="destructive" disabled={!enabled} onPress={stop}>
              <Text>{`Stop ${row.title}`}</Text>
            </Button>
            <Button variant="ghost" onPress={() => setPanel(null)}>
              <Text>Keep playing</Text>
            </Button>
          </View>
        </CardContent>
      )}
      {open === "move" && row.canMove && (
        <CardContent className="gap-3">
          <Text variant="label">Move to</Text>
          <View className="flex-row flex-wrap gap-2">
            {freeTables(reply, row.tableId).map((t) => (
              <Button key={t.tableId} size="sm" variant="outline" disabled={!enabled} onPress={() => moveTo(t.tableId)}>
                <Text>{t.name ?? `Table ${t.number}`}</Text>
              </Button>
            ))}
          </View>
        </CardContent>
      )}
    </Card>
  );
}

function OpenTabForm({ floor, enabled }: { floor: UseFloor; enabled: boolean }) {
  const [label, setLabel] = useState("");
  const open = async () => {
    const got = await floor.actions.openTab(label);
    if (got.ok) setLabel("");
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Open a tab</CardTitle>
        <CardDescription>A walk-up tab, for table time to go on later.</CardDescription>
      </CardHeader>
      <CardContent className="gap-3">
        <Input accessibilityLabel="Tab name" placeholder="Name on the tab" value={label} onChangeText={setLabel} onSubmitEditing={open} returnKeyType="done" maxLength={200} />
        <Button disabled={!enabled || !label.trim()} onPress={open}>
          <Text>Open a tab</Text>
        </Button>
      </CardContent>
    </Card>
  );
}

function Floor({ venueId }: { venueId: string }) {
  const floor = useFloor(venueId);
  const nowMs = useNowMs();
  const [panel, setPanel] = useState<Panel>(null);
  const { snapshot, action } = floor;
  const hour12 = phoneUses12Hours();
  const line = freshnessLine(snapshot, hour12);
  const enabled = canAct(snapshot, action.busy);
  // An archived venue (or one that took this account off its staff) shows as closed.
  const closed = closedLine(snapshot);
  const shown = !closed && (snapshot.load === "ready" || snapshot.load === "error") ? snapshot.received : null;
  const view = shown ? floorView(shown, nowMs, hour12) : null;

  return (
    <Screen>
      <Text variant="h1">Floor</Text>
      {line && (
        <Text variant="muted" aria-live="polite">
          {line}
        </Text>
      )}
      <Text variant="small" aria-live="polite" accessibilityLiveRegion="polite" className={action.kind === "done" ? "text-foreground" : "text-muted-foreground"}>
        {action.busy ? "Sending" : (action.note ?? "")}
      </Text>
      {!view && (
        <Card>
          <CardHeader>
            <CardDescription>{closed ?? (snapshot.load === "loading" ? (snapshot.online ? "Loading the floor" : "") : (snapshot.message ?? ""))}</CardDescription>
          </CardHeader>
          {!closed && (snapshot.load === "error" || snapshot.load === "unavailable" || !snapshot.online) && (
            <Button variant="outline" className="mx-4" onPress={() => void floor.refresh()}>
              <Text>Try again</Text>
            </Button>
          )}
        </Card>
      )}
      {view && shown && (
        <>
          {snapshot.load === "error" && snapshot.message && <Text variant="muted">{snapshot.message}</Text>}
          {view.tables.length === 0 && <Text variant="muted">No tables yet. Add them on the web venue app.</Text>}
          {view.tables.map((row) => (
            <TableCard key={row.tableId} row={row} view={view} reply={shown.reply} floor={floor} enabled={enabled} panel={panel} setPanel={setPanel} />
          ))}
          <OpenTabForm floor={floor} enabled={enabled} />
          <Text variant="h2">Open tabs</Text>
          {view.tabs.length === 0 && <Text variant="muted">No open tabs.</Text>}
          {view.tabs.map((t) => (
            <Button
              key={t.tabId}
              variant="outline"
              className="h-auto justify-between py-3"
              aria-label={`${t.label}, ${t.amount}. Open the tab.`}
              onPress={() => router.push(t.path as never)}
            >
              <View className="shrink gap-1">
                <Text>{t.label}</Text>
                <Text variant="caption">{t.running > 0 ? `${t.startedText}, ${t.running === 1 ? "1 table" : `${t.running} tables`} playing` : t.startedText}</Text>
              </View>
              <Text>{t.amount}</Text>
            </Button>
          ))}
        </>
      )}
    </Screen>
  );
}

export default function FloorScreen() {
  const { venueId } = useLocalSearchParams<{ venueId: string }>();
  return <VenueGate>{venueId ? <Floor venueId={venueId} /> : null}</VenueGate>;
}
