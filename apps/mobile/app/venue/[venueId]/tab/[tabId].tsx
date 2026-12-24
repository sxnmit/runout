// POS2 (tests/pos2-contract.md) and POS3-4 phone (tests/pos34-contract.md): one tab. The food
// and drink on it with quantity steps and a void that needs a reason, its table time so far,
// the running total (table time plus items, tax in, no tip and no rounding: checkout shows
// those), a rename, Add items and Close tab (which opens cash checkout). Money only from the
// server's snapshot; the total ticks once a second from the last answer.
import type { FloorTab, FloorTabReply } from "@runout/api/venue-floor-contract";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { VenueGate } from "@/components/venue/venue-gate";
import type { ApiCall } from "@/lib/api";
import { canAct, freshnessLine } from "@/lib/venue/actions";
import { closedLine, isVenueClosed, VENUE_CLOSED } from "@/lib/venue/closed";
import { serverNow, tabView } from "@/lib/venue/floor-view";
import { createOrderActions, type OrderState } from "@/lib/venue/order-actions";
import { linesView, nextQuantity, runningTotals, tabButtons, type LineRow } from "@/lib/venue/tab-lines";
import { floorClient, phoneUses12Hours, useFloor, useNowMs } from "@/lib/venue/use-floor";
import { posClient } from "@/lib/venue/use-pos";

type Read = { call: ApiCall<FloorTabReply>; receivedAtMs: number };

/** The tab a line change answered with, as a read that arrived now. */
const readOf = (tab: FloorTab, asOf: string): Read => ({ call: { ok: true, data: { tab, asOf }, status: 200 }, receivedAtMs: Date.now() });

/** The phone's own zone, for a tab read before any floor (times then read on this phone's clock). */
const phoneZone = () => {
  try {
    return new Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};

function TotalRow({ label, amount }: { label: string; amount: string }) {
  return (
    <View className="flex-row items-baseline justify-between gap-2">
      <Text variant="muted">{label}</Text>
      <Text variant="small" className="tabular-nums">
        {amount}
      </Text>
    </View>
  );
}

function ItemLine({ row, enabled, onStep, onVoid }: { row: LineRow; enabled: boolean; onStep: (quantity: number) => void; onVoid: (reason: string) => Promise<boolean> }) {
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState("");
  const send = async () => {
    if (await onVoid(reason)) {
      setVoiding(false);
      setReason("");
    }
  };
  return (
    <CardContent className="gap-2">
      <View className="flex-row items-baseline justify-between gap-2">
        <View className="flex-1">
          <Text variant="label">{`${row.name} ${row.quantityText}`}</Text>
          <Text variant="caption">{row.unitText}</Text>
        </View>
        <Text className="tabular-nums">{row.amount}</Text>
      </View>
      <View className="flex-row flex-wrap items-center gap-2">
        <Button size="icon" variant="outline" accessibilityLabel={`One less ${row.name}`} disabled={!enabled || !row.canLower} onPress={() => onStep(nextQuantity(row.quantity, -1))}>
          <Text>-</Text>
        </Button>
        <Text className="min-w-8 text-center tabular-nums">{String(row.quantity)}</Text>
        <Button size="icon" variant="outline" accessibilityLabel={`One more ${row.name}`} disabled={!enabled || !row.canRaise} onPress={() => onStep(nextQuantity(row.quantity, 1))}>
          <Text>+</Text>
        </Button>
        <Button size="sm" variant="ghost" disabled={!enabled} aria-expanded={voiding} onPress={() => setVoiding(!voiding)}>
          <Text>{voiding ? "Keep it" : "Void"}</Text>
        </Button>
      </View>
      {voiding && (
        <View className="gap-2">
          <Input
            accessibilityLabel="Reason for taking it off the tab"
            placeholder="Why is it coming off? (required)"
            value={reason}
            onChangeText={setReason}
            onSubmitEditing={send}
            returnKeyType="done"
            maxLength={200}
          />
          <Button variant="destructive" disabled={!enabled || reason.trim() === ""} onPress={send}>
            <Text>{`Take ${row.name} off`}</Text>
          </Button>
        </View>
      )}
    </CardContent>
  );
}

function Tab({ venueId, tabId }: { venueId: string; tabId: string }) {
  const floor = useFloor(venueId);
  const nowMs = useNowMs();
  const [read, setRead] = useState<Read | null>(null);
  const [good, setGood] = useState<Read | null>(null);
  const [label, setLabel] = useState<string | null>(null);
  const [order, setOrder] = useState<OrderState>({ busy: false, note: null, kind: null });
  const floorAsOf = floor.snapshot.received?.reply.asOf ?? null;
  const { poller } = floor;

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

  // Adds, quantity changes and voids on this tab. A success shows the server's tab at once.
  const orders = useMemo(
    () =>
      createOrderActions({
        client: posClient,
        venueId,
        tabId,
        floor: poller,
        onTab: (tab: FloorTab, asOf: string) => {
          const got = readOf(tab, asOf);
          setRead(got);
          setGood(got);
        },
        onChange: setOrder,
      }),
    [venueId, tabId, poller],
  );

  const { snapshot, action } = floor;
  const busy = action.busy || order.busy;
  const hour12 = phoneUses12Hours();
  const enabled = canAct(snapshot, busy);
  const line = freshnessLine(snapshot, hour12);
  const failed = read && !read.call.ok ? read.call : null;
  const closed = closedLine(snapshot) ?? (failed && isVenueClosed(failed) ? VENUE_CLOSED : null);
  // A tab this account can't see any more leaves the screen; other failures keep the last read.
  const gone = failed && (failed.code === "not-found" || failed.code === "not-signed-in") ? failed : null;
  const shown = !closed && !gone && good?.call.ok ? { data: good.call.data, receivedAtMs: good.receivedAtMs } : null;
  const reply = snapshot.received?.reply ?? null;
  const view = shown
    ? tabView({
        tab: shown.data.tab,
        tables: reply?.tables ?? [],
        timezone: reply?.timezone ?? shown.data.tab.tableTimes[0]?.timezone ?? phoneZone(),
        asOf: shown.data.asOf,
        receivedAtMs: shown.receivedAtMs,
        phoneNowMs: nowMs,
        hour12,
      })
    : null;
  const items = shown ? linesView(shown.data.tab) : [];
  // The venue's tax rate comes with the floor; until it arrives only table time is shown.
  const totals = shown && reply ? runningTotals({ tab: shown.data.tab, taxRateBp: reply.taxRateBp, atMs: serverNow(shown.data.asOf, shown.receivedAtMs, nowMs) }) : null;
  const buttons = shown ? tabButtons({ venueId, tab: shown.data.tab, snapshot, busy }) : null;
  // POS2's tabView still carries its old closeTab (always off); the button now follows tabButtons' close.
  const closeTab = buttons?.close ?? { enabled: false, path: "" };
  const note = busy ? "Sending" : (order.note ?? action.note ?? "");

  const rename = async () => {
    if (label === null) return;
    const got = await floor.actions.renameTab(tabId, label);
    if (got.ok) setLabel(null);
  };
  const step = (lineId: string) => (quantity: number) => void orders.change(lineId, quantity);
  const voidOne = (lineId: string) => async (reason: string) => (await orders.voidLine(lineId, reason)).ok;

  return (
    <Screen>
      <Text variant="h1">{view ? view.label : "Tab"}</Text>
      {line && (
        <Text variant="muted" aria-live="polite">
          {line}
        </Text>
      )}
      <Text variant="small" aria-live="polite" accessibilityLiveRegion="polite" className={order.kind === "done" ? "text-foreground" : "text-muted-foreground"}>
        {note}
      </Text>
      {closed && (
        <Card>
          <CardHeader>
            <CardTitle>Venue closed</CardTitle>
            <CardDescription>{closed}</CardDescription>
          </CardHeader>
        </Card>
      )}
      {!closed && !view && <Text variant="muted">{gone ? gone.message : failed ? failed.message : "Loading the tab"}</Text>}
      {view && (
        <>
          {failed && <Text variant="muted">{failed.message}</Text>}
          <Card>
            <CardHeader>
              <CardDescription>{view.closed ? "Closed" : "Running total"}</CardDescription>
              <Text variant="display" className="tabular-nums">
                {totals ? totals.total : view.amount}
              </Text>
            </CardHeader>
            {totals && (
              <CardContent className="gap-1">
                <TotalRow label="Table time" amount={totals.table} />
                <TotalRow label="Food and drink" amount={totals.items} />
                <TotalRow label="Tax" amount={totals.tax} />
                <Text variant="caption">A tip and the cash rounding come at checkout.</Text>
              </CardContent>
            )}
            {!view.closed && buttons && (
              <CardFooter className="flex-wrap gap-2">
                <Button className="flex-1" disabled={!closeTab.enabled} aria-disabled={!closeTab.enabled} onPress={() => router.push(closeTab.path as never)}>
                  <Text>Close tab</Text>
                </Button>
                <Button className="flex-1" variant="outline" disabled={!buttons.add.enabled} onPress={() => router.push(buttons.add.path as never)}>
                  <Text>Add items</Text>
                </Button>
              </CardFooter>
            )}
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Food and drink</CardTitle>
              {items.length === 0 && <CardDescription>Nothing on this tab yet. Tap Add items to put food and drink on it.</CardDescription>}
            </CardHeader>
            {items.map((row) => (
              <ItemLine key={row.lineId} row={row} enabled={enabled && !view.closed} onStep={step(row.lineId)} onVoid={voidOne(row.lineId)} />
            ))}
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Table time</CardTitle>
              <Text variant="h3" className="tabular-nums">
                {view.amount}
              </Text>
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
                  <Text className="tabular-nums">{l.amount}</Text>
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
        </>
      )}
    </Screen>
  );
}

export default function TabScreen() {
  const { venueId, tabId } = useLocalSearchParams<{ venueId: string; tabId: string }>();
  return <VenueGate>{venueId && tabId ? <Tab venueId={venueId} tabId={tabId} /> : null}</VenueGate>;
}
