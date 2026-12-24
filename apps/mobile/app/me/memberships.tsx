// /me/memberships: the signed-in person's venue memberships, with when each renews or ends, and
// cancel (confirm sheet, says when it ends), resume before it ends and remove an ended one.
// The rules and calls are in lib/memberships.ts; this file only lays them out. Joining a plan
// stays on the web (no checkout in the app).
import { useRouter } from "expo-router";
import { HeaderShownContext } from "expo-router/react-navigation";
import { use } from "react";
import { ActivityIndicator, RefreshControl, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MembershipCard } from "@/components/memberships/membership-card";
import { ConfirmSheet } from "@/components/signups/confirm-sheet";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { ME_ROUTES } from "@/lib/account";
import { screenTopPadding } from "@/lib/back";
import { ordered, rowView, sheetWords } from "@/lib/memberships";
import { useMemberships } from "@/lib/use-memberships";

export default function MyMembershipsScreen() {
  const insets = useSafeAreaInsets();
  // Under the root stack's shared header, which already clears the status bar and draws Back.
  const headerShown = use(HeaderShownContext);
  const router = useRouter();
  const { state, act } = useMemberships();
  const { list, ask, busy, error, said, refreshing, now } = state;
  const rows = list.kind === "ready" ? ordered(list.rows, now) : [];
  const asked = ask && list.kind === "ready" ? list.rows.find((m) => m.id === ask.id) ?? null : null;
  const words = ask && asked ? sheetWords(ask, asked, now) : null;

  return (
    <View className="flex-1 bg-background">
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-6 px-4 pb-8"
        contentContainerStyle={{ paddingTop: screenTopPadding(headerShown, insets.top) }}
        refreshControl={list.kind === "ready" ? <RefreshControl refreshing={refreshing} onRefresh={() => void act.load(true)} /> : undefined}
      >
        <View className="gap-1">
          <Text variant="h1">My memberships</Text>
          <Text variant="muted">Your memberships at pool halls: when each renews or ends.</Text>
        </View>

        {list.kind === "off" && (
          <Card>
            <CardHeader>
              <CardTitle>Memberships aren&apos;t available here</CardTitle>
              <CardDescription>{list.message}</CardDescription>
            </CardHeader>
          </Card>
        )}

        {list.kind === "loading" && <ActivityIndicator accessibilityLabel="Loading your memberships" />}

        {list.kind === "signed-out" && (
          <Card>
            <CardHeader>
              <CardTitle>Sign in to see your memberships</CardTitle>
              <CardDescription>Memberships belong to your Runout account, so they show on any phone you sign in on.</CardDescription>
            </CardHeader>
            <CardFooter className="flex-wrap">
              <Button onPress={() => router.push(ME_ROUTES.signIn)}>
                <Text>Sign in</Text>
              </Button>
              <Button variant="outline" onPress={() => router.push(ME_ROUTES.signUp)}>
                <Text>Create account</Text>
              </Button>
            </CardFooter>
          </Card>
        )}

        {(list.kind === "offline" || list.kind === "error") && (
          <Card>
            <CardHeader>
              <CardTitle>{list.kind === "offline" ? "You're offline" : "Couldn't load your memberships"}</CardTitle>
              <CardDescription>{list.message}</CardDescription>
            </CardHeader>
            <CardFooter>
              <Button variant="outline" onPress={() => void act.load()}>
                <Text>Try again</Text>
              </Button>
            </CardFooter>
          </Card>
        )}

        {said ? (
          <Text aria-live="polite" className="text-small text-status-ok">
            {said}
          </Text>
        ) : null}
        {error && !ask ? (
          <Text aria-live="polite" className="text-small text-status-danger">
            {error}
          </Text>
        ) : null}
        {list.kind === "ready" && list.stale ? (
          <Text aria-live="polite" className="text-small text-status-caution">
            {list.stale}
          </Text>
        ) : null}

        {list.kind === "ready" && rows.length === 0 && (
          <Card>
            <CardHeader>
              <CardTitle>No memberships yet</CardTitle>
              <CardDescription>When you join a pool hall&apos;s membership plan, it shows here with when it renews.</CardDescription>
            </CardHeader>
            <CardFooter>
              <Button onPress={() => router.push("/venues")}>
                <Text>Find a hall</Text>
              </Button>
            </CardFooter>
          </Card>
        )}

        {rows.length > 0 && (
          <View className="gap-3">
            {rows.map((m) => (
              <MembershipCard
                key={m.id}
                m={m}
                view={rowView(m, now)}
                busy={busy !== null}
                onCancel={(id) => act.ask("cancel", id)}
                onResume={(id) => void act.resume(id)}
                onRemove={(id) => act.ask("remove", id)}
              />
            ))}
          </View>
        )}
      </ScrollView>

      <ConfirmSheet
        open={words !== null}
        title={words?.title ?? ""}
        body={words?.body ?? ""}
        confirm={words?.confirm ?? ""}
        busyLabel={words?.busy}
        keep={words?.keep}
        busy={busy !== null}
        error={error}
        onConfirm={() => void act.confirm()}
        onClose={act.close}
      />
    </View>
  );
}
