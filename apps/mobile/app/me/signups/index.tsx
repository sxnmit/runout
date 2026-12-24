// /me/signups: the sign-ups made on this phone (lib/signup-codes.ts), Upcoming and Past.
// Each row checks where it stands when the screen opens and on pull to refresh.
import { useRouter } from "expo-router";
import { HeaderShownContext } from "expo-router/react-navigation";
import { use, useState } from "react";
import { Platform, RefreshControl, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ConfirmSheet } from "@/components/signups/confirm-sheet";
import { LinkOffer } from "@/components/signups/link-offer";
import { SignupRow } from "@/components/signups/signup-row";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { screenTopPadding, showsScrollBar } from "@/lib/back";
import { cancelLabel, sections, type Row } from "@/lib/my-signups";
import { useAccount } from "@/lib/use-account";
import { useMySignups } from "@/lib/use-my-signups";

export default function MySignUpsScreen() {
  const insets = useSafeAreaInsets();
  // Under the root stack's shared header (components/stack-header.tsx), which already clears
  // the status bar and draws Back; the same top edge as components/screen.tsx.
  const headerShown = use(HeaderShownContext);
  const router = useRouter();
  const list = useMySignups();
  const { state: account } = useAccount();
  const [asking, setAsking] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { upcoming, past } = sections(list.rows);

  const ask = (row: Row) => {
    setError(null);
    setAsking(row);
  };
  const confirm = async () => {
    if (!asking) return;
    setBusy(true);
    setError(null);
    const outcome = await list.cancel(asking);
    setBusy(false);
    if (outcome.ok || outcome.kind === "no-match" || outcome.kind === "started") setAsking(null);
    else setError(outcome.message);
  };

  const waiting = asking?.seen?.status === "waiting";
  const eventName = asking?.seen?.eventName ?? "this event";

  return (
    <View className="flex-1 bg-background">
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-6 px-4 pb-8"
        contentContainerStyle={{ paddingTop: screenTopPadding(headerShown, insets.top) }}
        refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} />}
        showsVerticalScrollIndicator={showsScrollBar(Platform.OS)}
      >
        <Text variant="h1">My sign-ups</Text>
        {!list.online && <Text variant="muted">This version of the app isn&apos;t set up to reach Runout, so statuses can&apos;t be checked.</Text>}

        {list.rows.length > 0 && <LinkOffer account={account} manual />}

        {list.loaded && list.rows.length === 0 && (
          <Card>
            <CardHeader>
              <CardTitle>No sign-ups on this phone yet</CardTitle>
              <CardDescription>When you sign up for an event in this app, it shows here so you can check or cancel it.</CardDescription>
            </CardHeader>
            <CardFooter>
              <Button onPress={() => router.push("/events")}>
                <Text>Find an event</Text>
              </Button>
            </CardFooter>
          </Card>
        )}

        {upcoming.length > 0 && (
          <View className="gap-3">
            <Text variant="h2">Upcoming</Text>
            {upcoming.map((row) => (
              <SignupRow key={row.eventId} row={row} checking={list.checking.has(row.eventId)} failed={list.failed.has(row.eventId)} onCancel={ask} onClear={list.clear} />
            ))}
          </View>
        )}

        {past.length > 0 && (
          <View className="gap-3">
            <Text variant="h2">Past</Text>
            {past.map((row) => (
              <SignupRow key={row.eventId} row={row} checking={list.checking.has(row.eventId)} failed={list.failed.has(row.eventId)} onCancel={ask} onClear={list.clear} />
            ))}
          </View>
        )}
      </ScrollView>

      <ConfirmSheet
        open={asking !== null}
        title={waiting ? "Leave the waiting list?" : "Cancel your sign-up?"}
        body={
          waiting
            ? `You'll come off the waiting list for ${eventName}. To get back on, you'd sign up again.`
            : `Your spot in ${eventName} goes to the next person waiting. To play, you'd sign up again.`
        }
        confirm={cancelLabel(asking?.seen?.status ?? null)}
        busy={busy}
        error={error}
        onConfirm={confirm}
        onClose={() => setAsking(null)}
      />
    </View>
  );
}
