// POS3-4 phone (tests/pos34-contract.md): a cash payment's receipt, read from what was written
// at checkout (never worked out again), on the venue's clock, and shared as text through the
// share sheet. Never saved as a file: a tab's name is a customer's.
import type { ReceiptReply } from "@runout/api/venue-pos-contract";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Share, View } from "react-native";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { VenueGate } from "@/components/venue/venue-gate";
import type { ApiCall } from "@/lib/api";
import { isVenueClosed, VENUE_CLOSED } from "@/lib/venue/closed";
import { floorPath } from "@/lib/venue/entry";
import { receiptShareText, receiptView, type ReceiptRow } from "@/lib/venue/receipt-view";
import { phoneUses12Hours } from "@/lib/venue/use-floor";
import { posClient } from "@/lib/venue/use-pos";

function Line({ row, strong }: { row: ReceiptRow; strong?: boolean }) {
  return (
    <View className="flex-row items-baseline justify-between gap-2">
      <View className="flex-1">
        <Text variant={strong ? "label" : "small"}>{row.label}</Text>
        {row.detail && <Text variant="caption">{row.detail}</Text>}
      </View>
      <Text variant={strong ? "h3" : "small"} className="tabular-nums">
        {row.amount}
      </Text>
    </View>
  );
}

function ReceiptScreenBody({ venueId, paymentId }: { venueId: string; paymentId: string }) {
  const [read, setRead] = useState<ApiCall<ReceiptReply> | null>(null);
  const [shareNote, setShareNote] = useState<string | null>(null);

  useEffect(() => {
    const stop = new AbortController();
    posClient.receipt(venueId, paymentId, stop.signal).then((call) => {
      if (stop.signal.aborted || (!call.ok && call.code === "cancelled")) return;
      setRead(call);
    });
    return () => stop.abort();
  }, [venueId, paymentId]);

  const view = read?.ok ? receiptView(read.data.receipt, phoneUses12Hours()) : null;
  const closed = read && !read.ok && isVenueClosed(read) ? VENUE_CLOSED : null;

  const share = async () => {
    if (!view) return;
    try {
      await Share.share({ message: receiptShareText(view) });
      setShareNote(null);
    } catch {
      setShareNote("Couldn't open the share sheet. Try again.");
    }
  };

  return (
    <Screen>
      <Text variant="h1">Receipt</Text>
      {closed && (
        <Card>
          <CardHeader>
            <CardTitle>Venue closed</CardTitle>
            <CardDescription>{closed}</CardDescription>
          </CardHeader>
        </Card>
      )}
      {!closed && !read && <Text variant="muted">Loading the receipt</Text>}
      {!closed && read && !read.ok && <Text variant="muted">{read.message}</Text>}
      {view && (
        <>
          <Card>
            <CardHeader>
              <CardTitle>{view.venueName}</CardTitle>
              <CardDescription>{`${view.tabLabel}, paid in cash at ${view.paidText}`}</CardDescription>
              <CardDescription>{`Business day ${view.dayText}`}</CardDescription>
            </CardHeader>
            <CardContent className="gap-2">
              {view.rows.map((row, i) => (
                <Line key={`row-${i}`} row={row} />
              ))}
            </CardContent>
            <CardContent className="gap-1 border-t border-border pt-3">
              {view.totals.map((row) => (
                <Line key={row.label} row={row} strong={row.label === "Total" || row.label === "Change"} />
              ))}
            </CardContent>
          </Card>
          <View className="gap-2">
            <Button size="lg" onPress={share}>
              <Text>Share the receipt</Text>
            </Button>
            {shareNote && (
              <Text variant="caption" aria-live="polite">
                {shareNote}
              </Text>
            )}
            <Button variant="outline" onPress={() => router.replace(floorPath(venueId) as never)}>
              <Text>Back to the floor</Text>
            </Button>
          </View>
        </>
      )}
    </Screen>
  );
}

export default function ReceiptScreen() {
  const { venueId, paymentId } = useLocalSearchParams<{ venueId: string; tabId: string; paymentId: string }>();
  return <VenueGate>{venueId && paymentId ? <ReceiptScreenBody venueId={venueId} paymentId={paymentId} /> : null}</VenueGate>;
}
