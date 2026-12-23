// POS2 (tests/pos2-contract.md): /venue, the venues this account is on the staff of. Each
// row opens that venue's floor. Only venues the server lists for this account appear.
import type { MyVenuesReply } from "@runout/api/contract";
import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { VenueGate } from "@/components/venue/venue-gate";
import type { ApiCall } from "@/lib/api";
import { NO_VENUES, venueListView } from "@/lib/venue/entry";
import { floorClient } from "@/lib/venue/use-floor";

function VenuePicker() {
  const [venues, setVenues] = useState<ApiCall<MyVenuesReply> | null>(null);
  const load = useCallback(() => {
    setVenues(null);
    floorClient.myVenues().then(setVenues);
  }, []);
  useEffect(() => {
    let live = true;
    floorClient.myVenues().then((got) => {
      if (live) setVenues(got);
    });
    return () => {
      live = false;
    };
  }, []);

  const rows = venues?.ok ? venueListView(venues.data) : [];
  return (
    <Screen>
      <Text variant="h1">Venue staff</Text>
      {venues === null && <Text variant="muted">Loading your venues</Text>}
      {venues && !venues.ok && (
        <Card>
          <CardHeader>
            <CardDescription aria-live="polite">{venues.message}</CardDescription>
          </CardHeader>
          <Button variant="outline" className="mx-4" onPress={load}>
            <Text>Try again</Text>
          </Button>
        </Card>
      )}
      {venues?.ok && rows.length === 0 && <Text variant="muted">{NO_VENUES}</Text>}
      {rows.map((row) => (
        <Button
          key={row.venueId}
          variant="outline"
          className="justify-between"
          aria-label={`${row.name}, ${row.roleLabel}. Open the floor.`}
          onPress={() => router.push(row.path as never)}
        >
          <Text>{row.name}</Text>
          <Text variant="muted">{row.roleLabel}</Text>
        </Button>
      ))}
      {rows.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Tables and rates</CardTitle>
            <CardDescription>Set up tables and prices on the web venue app. The phone runs the floor.</CardDescription>
          </CardHeader>
        </Card>
      )}
    </Screen>
  );
}

export default function VenueHome() {
  return (
    <VenueGate>
      <VenuePicker />
    </VenueGate>
  );
}
