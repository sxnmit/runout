// /me/memberships: the signed-in person's venue memberships, with when each renews or ends, and
// cancel (confirm sheet, says when it ends), resume before it ends and remove an ended one.
// A running one also opens its member pass (app/me/pass.tsx), to show at the hall's counter.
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
import { ME_ROUTES, passHref } from "@/lib/account";
import { screenTopPadding } from "@/lib/back";
import { ordered, rowView, sheetWords, split, type MyMembership } from "@/lib/memberships";
import { cn } from "@/lib/utils";
import { useMemberships } from "@/lib/use-memberships";

export default function MyMembershipsScreen() {
  const insets = useSafeAreaInsets();
  // Under the root stack's shared header, which already clears the status bar and draws Back.
  const headerShown = use(HeaderShownContext);
  const router = useRouter();
  const { state, act } = useMemberships();
  const { list, ask, busy, error, said, refreshing, now } = state;
  const rows = list.kind === "ready" ? ordered(list.rows, now) : [];
  const { current, past } = split(rows, now);
  const asked = ask && list.kind === "ready" ? list.rows.find((m) => m.id === ask.id) ?? null : null;
  const words = ask && asked ? sheetWords(ask, asked, now) : null;

  const section = (title: string, items: MyMembership[]) =>
    items.length === 0 ? null : (
      <View className="gap-3" key={title}>
        <Text variant="h2">{title}</Text>
        {items.map((m) => (
          <MembershipCard
            key={m.id}
            m={m}
            view={rowView(m, now)}
            busy={busy !== null}
            onCancel={(id) => act.ask("cancel", id)}
            onResume={(id) => void act.resume(id)}
            onRemove={(id) => act.ask("remove", id)}
            onPass={(id) => router.push(passHref(id) as never)}
          />
        ))}
      </View>
    );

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

        {said ? <Notice tone="ok" text={said} /> : null}
        {error && !ask ? <Notice tone="danger" text={error} /> : null}
        {list.kind === "ready" && list.stale ? <Notice tone="caution" text={list.stale} /> : null}

        {list.kind === "ready" && rows.length === 0 && (
          <Card>
            <CardHeader>
              <CardTitle>No memberships yet</CardTitle>
              <CardDescription>
                Many pool halls sell a membership with member prices on tables and events. Find a hall near you; when you join one of its plans, it shows here with the date it renews.
              </CardDescription>
            </CardHeader>
            <CardFooter>
              <Button onPress={() => router.push("/venues")}>
                <Text>Find a hall</Text>
              </Button>
            </CardFooter>
          </Card>
        )}

        {section("Current", current)}
        {section("Past", past)}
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

const NOTICE: Record<"ok" | "caution" | "danger", string> = {
  ok: "border-status-ok",
  caution: "border-status-caution",
  danger: "border-status-danger",
};

/** What the last step did, or why it didn't: a bordered note above the list, read out when it appears. */
function Notice({ tone, text }: { tone: keyof typeof NOTICE; text: string }) {
  return (
    <View className={cn("rounded-box border-2 bg-card px-4 py-3", NOTICE[tone])} aria-live="polite">
      <Text variant="small">{text}</Text>
    </View>
  );
}
