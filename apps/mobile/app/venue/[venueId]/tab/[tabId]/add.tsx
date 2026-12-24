// POS3-4 phone (tests/pos34-contract.md): put food and drink on a tab. The venue's menu by
// section (hidden items left out), each item with its price and stock, a quantity step up to
// what one line holds or the stock left, and Add. Sold-out items are shown and can't be added.
// The menu is set up on the web venue app; the phone only reads it.
import type { MenuReply } from "@runout/api/venue-menu-contract";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { VenueGate } from "@/components/venue/venue-gate";
import type { ApiCall } from "@/lib/api";
import { canAct, freshnessLine } from "@/lib/venue/actions";
import { closedLine, isVenueClosed, VENUE_CLOSED } from "@/lib/venue/closed";
import { MENU_EMPTY, menuView, type MenuRow } from "@/lib/venue/menu-view";
import { createOrderActions, type OrderState } from "@/lib/venue/order-actions";
import { phoneUses12Hours, useFloor } from "@/lib/venue/use-floor";
import { posClient } from "@/lib/venue/use-pos";

function ItemRow({ row, enabled, onAdd }: { row: MenuRow; enabled: boolean; onAdd: (quantity: number) => Promise<boolean> }) {
  const [quantity, setQuantity] = useState(1);
  const most = Math.max(1, row.maxQuantity);
  const shownQuantity = Math.min(quantity, most);
  // A sold-out item stays on the list with its buttons off.
  const can = enabled && row.canAdd;
  const add = async () => {
    if (await onAdd(shownQuantity)) setQuantity(1);
  };
  return (
    <CardContent className="gap-2">
      <View className="flex-row items-baseline justify-between gap-2">
        <View className="flex-1">
          <Text variant="label" className={row.canAdd ? undefined : "text-muted-foreground"}>
            {row.name}
          </Text>
          {row.stockText && <Text variant="caption">{row.stockText}</Text>}
        </View>
        <Text className="tabular-nums">{row.price}</Text>
      </View>
      <View className="flex-row flex-wrap items-center gap-2">
        <Button size="icon" variant="outline" accessibilityLabel={`One less ${row.name}`} disabled={!can || shownQuantity <= 1} onPress={() => setQuantity(Math.max(1, shownQuantity - 1))}>
          <Text>-</Text>
        </Button>
        <Text className="min-w-8 text-center tabular-nums">{row.canAdd ? String(shownQuantity) : "0"}</Text>
        <Button size="icon" variant="outline" accessibilityLabel={`One more ${row.name}`} disabled={!can || shownQuantity >= most} onPress={() => setQuantity(Math.min(most, shownQuantity + 1))}>
          <Text>+</Text>
        </Button>
        <Button className="flex-1" disabled={!can} aria-disabled={!can} onPress={add}>
          <Text>{!row.canAdd ? (row.stockText ?? "Sold out") : shownQuantity === 1 ? `Add ${row.name}` : `Add ${row.name} x${shownQuantity}`}</Text>
        </Button>
      </View>
    </CardContent>
  );
}

function AddItems({ venueId, tabId }: { venueId: string; tabId: string }) {
  const floor = useFloor(venueId);
  const [menu, setMenu] = useState<ApiCall<MenuReply> | null>(null);
  const [order, setOrder] = useState<OrderState>({ busy: false, note: null, kind: null });
  const [round, setRound] = useState(0);
  const { poller, snapshot } = floor;

  // Read the menu when the screen opens, and again after each add (the stock left changes).
  useEffect(() => {
    const stop = new AbortController();
    posClient.menu(venueId, stop.signal).then((call) => {
      if (stop.signal.aborted || (!call.ok && call.code === "cancelled")) return;
      setMenu(call);
    });
    return () => stop.abort();
  }, [venueId, round]);

  const orders = useMemo(() => createOrderActions({ client: posClient, venueId, tabId, floor: poller, onChange: setOrder }), [venueId, tabId, poller]);

  const hour12 = phoneUses12Hours();
  const enabled = canAct(snapshot, order.busy || floor.action.busy);
  const line = freshnessLine(snapshot, hour12);
  const closed = closedLine(snapshot) ?? (menu && !menu.ok && isVenueClosed(menu) ? VENUE_CLOSED : null) ?? (order.kind === "closed" ? VENUE_CLOSED : null);
  const view = !closed && menu?.ok ? menuView(menu.data) : null;
  const tab = snapshot.received?.reply.tabs.find((t) => t.tabId === tabId) ?? null;

  const add = (menuItemId: string) => async (quantity: number) => {
    const got = await orders.add(menuItemId, quantity);
    setRound((n) => n + 1);
    return got.ok;
  };

  return (
    <Screen>
      <View className="gap-1">
        <Text variant="h1">Add items</Text>
        {tab && <Text variant="lead">{`To ${tab.label}`}</Text>}
      </View>
      {line && (
        <Text variant="muted" aria-live="polite">
          {line}
        </Text>
      )}
      <Text variant="small" aria-live="polite" accessibilityLiveRegion="polite" className={order.kind === "done" ? "text-foreground" : "text-muted-foreground"}>
        {order.busy ? "Adding" : (order.note ?? "")}
      </Text>
      {closed && (
        <Card>
          <CardHeader>
            <CardTitle>Venue closed</CardTitle>
            <CardDescription>{closed}</CardDescription>
          </CardHeader>
        </Card>
      )}
      {!closed && !menu && <Text variant="muted">Loading the menu</Text>}
      {!closed && menu && !menu.ok && <Text variant="muted">{menu.message}</Text>}
      {view?.empty && (
        <Card>
          <CardHeader>
            <CardDescription>{MENU_EMPTY}</CardDescription>
          </CardHeader>
        </Card>
      )}
      {view?.sections.map((section) => (
        <Card key={section.category}>
          <CardHeader>
            <CardTitle>{section.category}</CardTitle>
          </CardHeader>
          {section.items.map((row) => (
            <ItemRow key={row.menuItemId} row={row} enabled={enabled} onAdd={add(row.menuItemId)} />
          ))}
        </Card>
      ))}
    </Screen>
  );
}

export default function AddItemsScreen() {
  const { venueId, tabId } = useLocalSearchParams<{ venueId: string; tabId: string }>();
  return <VenueGate>{venueId && tabId ? <AddItems venueId={venueId} tabId={tabId} /> : null}</VenueGate>;
}
