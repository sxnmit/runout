// POS3-4 phone (tests/pos34-contract.md): close a tab with cash. Table time, food and drink,
// tax, a fixed tip (never taxed), the cash total rounded to 5 cents in a CAD venue, the cash
// handed over with one-tap amounts, and the change. One payment key for this screen visit, so
// a lost reply can be sent again and the payment is never taken twice. Cash only. The receipt
// replaces this screen, so Back never reopens a paid checkout.
import type { FloorTabReply } from "@runout/api/venue-floor-contract";
import { STALE_TOTAL } from "@runout/domain/venue-pos";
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
import { freshnessLine } from "@/lib/venue/actions";
import { cashTotals, changeDue, checkoutLabel, MONEY_UNREADABLE, newCheckoutKey, parseMoney, quickTendered, signedCents } from "@/lib/venue/checkout";
import { createCheckout, type CheckoutState } from "@/lib/venue/checkout-flow";
import { closedLine, isVenueClosed, VENUE_CLOSED } from "@/lib/venue/closed";
import { floorPath } from "@/lib/venue/entry";
import { serverNow } from "@/lib/venue/floor-view";
import { formatCents } from "@/lib/venue/format";
import { receiptPath } from "@/lib/venue/pos-paths";
import { floorClient, phoneUses12Hours, useFloor, useNowMs } from "@/lib/venue/use-floor";
import { phoneRandomBytes, posClient } from "@/lib/venue/use-pos";

type Read = { call: ApiCall<FloorTabReply>; receivedAtMs: number };

function Row({ label, amount, strong }: { label: string; amount: string; strong?: boolean }) {
  return (
    <View className="flex-row items-baseline justify-between gap-2">
      <Text variant={strong ? "label" : "muted"}>{label}</Text>
      <Text variant={strong ? "h2" : "small"} className="tabular-nums">
        {amount}
      </Text>
    </View>
  );
}

function Checkout({ venueId, tabId }: { venueId: string; tabId: string }) {
  const floor = useFloor(venueId);
  const nowMs = useNowMs();
  const [read, setRead] = useState<Read | null>(null);
  const [round, setRound] = useState(0);
  const [tipText, setTipText] = useState("");
  const [tenderedText, setTenderedText] = useState("");
  const { snapshot, poller } = floor;

  // Read the tab when the screen opens, and again after a stale total or a paid tab.
  useEffect(() => {
    const stop = new AbortController();
    floorClient.tab(venueId, tabId, stop.signal).then((call) => {
      if (stop.signal.aborted || (!call.ok && call.code === "cancelled")) return;
      setRead({ call, receivedAtMs: Date.now() });
    });
    return () => stop.abort();
  }, [venueId, tabId, round]);

  // One checkout, and so one payment key, for this screen visit.
  const [state, setState] = useState<CheckoutState | null>(null);
  const checkout = useMemo(
    () =>
      createCheckout({
        client: posClient,
        venueId,
        tabId,
        online: () => poller.snapshot().online,
        newKey: () => newCheckoutKey(phoneRandomBytes),
        readTab: async () => {
          setRound((n) => n + 1);
          await poller.refresh();
        },
        onChange: setState,
      }),
    // The floor's poller is one per venue for the whole app, so this runs once per visit.
    [venueId, tabId, poller],
  );
  const now = state ?? checkout.state();

  // Paid: the receipt takes this screen's place.
  const paidId = now.phase === "paid" ? (now.receipt?.paymentId ?? null) : null;
  useEffect(() => {
    if (paidId) router.replace(receiptPath(venueId, tabId, paidId) as never);
  }, [paidId, venueId, tabId]);

  const hour12 = phoneUses12Hours();
  const line = freshnessLine(snapshot, hour12);
  const reply = snapshot.received?.reply ?? null;
  const failed = read && !read.call.ok ? read.call : null;
  const closed =
    closedLine(snapshot) ?? (failed && isVenueClosed(failed) ? VENUE_CLOSED : null) ?? (now.phase === "venue-closed" ? VENUE_CLOSED : null);
  const tabRead = read?.call.ok ? { tab: read.call.data.tab, asOf: read.call.data.asOf, receivedAtMs: read.receivedAtMs } : null;
  const currency = reply?.currency ?? tabRead?.tab.currency ?? "CAD";

  const tipCents = tipText.trim() === "" ? 0 : parseMoney(tipText);
  const totals =
    tabRead && reply && tipCents !== null
      ? cashTotals({ tab: tabRead.tab, taxRateBp: reply.taxRateBp, currency, tipCents, atMs: serverNow(tabRead.asOf, tabRead.receivedAtMs, nowMs) })
      : null;
  const tenderedCents = totals?.nothingOwed ? 0 : tenderedText.trim() === "" ? null : parseMoney(tenderedText);
  const change = totals && tenderedCents !== null ? changeDue(tenderedCents, totals.totalCents) : null;
  const money = (cents: number) => formatCents(cents, currency);
  const sending = now.phase === "sending";
  const finished = now.phase === "paid" || now.phase === "closed-empty";
  const tabClosed = tabRead ? tabRead.tab.endedAt !== null : false;
  const canPay = !!totals && !sending && !finished && !tabClosed && snapshot.online && tenderedCents !== null && change !== null;
  const staleNote = now.phase === "stale" ? (now.message ?? STALE_TOTAL) : null;

  const take = () => {
    if (!totals || tenderedCents === null || tipCents === null) return;
    void checkout.pay({ tipCents, expectTotalCents: totals.totalCents, tenderedCents });
  };
  const backToFloor = () => router.replace(floorPath(venueId) as never);

  return (
    <Screen>
      <View className="gap-1">
        <Text variant="h1">Checkout</Text>
        {tabRead && <Text variant="lead">{tabRead.tab.label}</Text>}
      </View>
      {line && (
        <Text variant="muted" aria-live="polite">
          {line}
        </Text>
      )}
      <Text variant="small" aria-live="polite" accessibilityLiveRegion="polite" className="text-muted-foreground">
        {sending ? "Sending the payment" : now.phase === "stale" ? "" : (now.message ?? "")}
      </Text>
      {closed && (
        <Card>
          <CardHeader>
            <CardTitle>Venue closed</CardTitle>
            <CardDescription>{closed}</CardDescription>
          </CardHeader>
        </Card>
      )}
      {!closed && now.phase === "closed-empty" && (
        <Card>
          <CardHeader>
            <CardTitle>Tab closed</CardTitle>
            <CardDescription>Nothing was owed, so no payment was taken.</CardDescription>
          </CardHeader>
          <CardFooter>
            <Button className="flex-1" onPress={backToFloor}>
              <Text>Back to the floor</Text>
            </Button>
          </CardFooter>
        </Card>
      )}
      {!closed && !finished && !tabRead && <Text variant="muted">{failed ? failed.message : "Loading the tab"}</Text>}
      {!closed && !finished && tabRead && tabClosed && (
        <Card>
          <CardHeader>
            <CardTitle>This tab is closed</CardTitle>
          </CardHeader>
          <CardFooter>
            <Button className="flex-1" variant="outline" onPress={backToFloor}>
              <Text>Back to the floor</Text>
            </Button>
          </CardFooter>
        </Card>
      )}
      {!closed && !finished && tabRead && !tabClosed && (
        <>
          {staleNote && (
            <Card>
              <CardHeader>
                <CardTitle>The total changed</CardTitle>
                <CardDescription aria-live="polite">{staleNote}</CardDescription>
              </CardHeader>
            </Card>
          )}
          <Card>
            <CardHeader>
              <CardDescription>{totals?.nothingOwed ? "Nothing owed" : "Cash total"}</CardDescription>
              <Text variant="display" className="tabular-nums">
                {totals ? money(totals.totalCents) : "..."}
              </Text>
            </CardHeader>
            {totals && (
              <CardContent className="gap-1">
                <Row label="Table time" amount={money(totals.tableCents)} />
                <Row label="Food and drink" amount={money(totals.itemsCents)} />
                <Row label="Tax" amount={money(totals.taxCents)} />
                {totals.tipCents > 0 && <Row label="Tip" amount={money(totals.tipCents)} />}
                {totals.roundingCents !== 0 && <Row label="Cash rounding" amount={signedCents(totals.roundingCents, currency)} />}
              </CardContent>
            )}
            {!reply && (
              <CardContent>
                <Text variant="muted">Waiting for the floor, for the venue's tax rate.</Text>
              </CardContent>
            )}
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Tip</CardTitle>
              <CardDescription>A fixed amount, never taxed. Leave blank for none.</CardDescription>
            </CardHeader>
            <CardContent className="gap-2">
              <Input accessibilityLabel="Tip amount" placeholder="0.00" inputMode="decimal" keyboardType="decimal-pad" value={tipText} onChangeText={setTipText} maxLength={12} editable={!sending} />
              {tipCents === null && <Text variant="caption">{MONEY_UNREADABLE}</Text>}
            </CardContent>
          </Card>
          {totals && !totals.nothingOwed && (
            <Card>
              <CardHeader>
                <CardTitle>Cash handed over</CardTitle>
              </CardHeader>
              <CardContent className="gap-3">
                <View className="flex-row flex-wrap gap-2">
                  {quickTendered(totals.totalCents).map((cents) => (
                    <Button key={cents} size="sm" variant={tenderedCents === cents ? "default" : "outline"} aria-pressed={tenderedCents === cents} disabled={sending} onPress={() => setTenderedText(`${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`)}>
                      <Text className="tabular-nums">{cents === totals.totalCents ? `Exact ${money(cents)}` : money(cents)}</Text>
                    </Button>
                  ))}
                </View>
                <Input accessibilityLabel="Cash handed over" placeholder="0.00" inputMode="decimal" keyboardType="decimal-pad" value={tenderedText} onChangeText={setTenderedText} maxLength={12} editable={!sending} />
                {tenderedText.trim() !== "" && tenderedCents === null && <Text variant="caption">{MONEY_UNREADABLE}</Text>}
                {tenderedCents !== null && change === null && <Text variant="caption">That's less than the total.</Text>}
                {change !== null && <Row label="Change" amount={money(change)} strong />}
              </CardContent>
            </Card>
          )}
          <View className="gap-2">
            <Button size="lg" disabled={!canPay} aria-disabled={!canPay} onPress={take}>
              <Text>{totals ? checkoutLabel(totals, currency) : "Take cash"}</Text>
            </Button>
            {now.phase === "unsure" && (
              <Button variant="outline" disabled={sending || !snapshot.online} onPress={() => void checkout.retry()}>
                <Text>Send again</Text>
              </Button>
            )}
          </View>
        </>
      )}
    </Screen>
  );
}

export default function CheckoutScreen() {
  const { venueId, tabId } = useLocalSearchParams<{ venueId: string; tabId: string }>();
  return <VenueGate>{venueId && tabId ? <Checkout venueId={venueId} tabId={tabId} /> : null}</VenueGate>;
}
