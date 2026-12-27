// /me/pass?id=<membership id>: the member pass, to show at a hall's counter. Big and plain: the
// hall, the person's name, Member or Not a member right now, the plan and the same status line
// staff see in the hall's member list, a clock that ticks to the second (an old screenshot
// shows a frozen time), and when Runout last said so. Check again reads the list once more.
// No id, code, email or phone is shown. Words and rules: lib/member-pass.ts and
// @runout/domain/member-check; the read is My memberships' own (lib/use-memberships.ts).
import { useLocalSearchParams, useRouter } from "expo-router";
import { HeaderShownContext } from "expo-router/react-navigation";
import { use, useEffect, useState } from "react";
import { ActivityIndicator, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { clockDay, clockText } from "@runout/domain/member-check";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { ME_ROUTES } from "@/lib/account";
import { screenTopPadding } from "@/lib/back";
import { passScreen } from "@/lib/member-pass";
import { useMemberships } from "@/lib/use-memberships";
import { cn } from "@/lib/utils";

/** The ticking clock: the phone's time to the second, so staff can tell a live pass from a picture. */
function useClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

export default function MemberPassScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const insets = useSafeAreaInsets();
  const headerShown = use(HeaderShownContext);
  const router = useRouter();
  const { state, act } = useMemberships();
  const now = useClock();
  const view = passScreen(state.list, String(id ?? ""), now);
  const checking = state.refreshing || state.list.kind === "loading";

  return (
    <View className="flex-1 bg-background">
      <ScrollView className="flex-1" contentContainerClassName="gap-6 px-4 pb-8" contentContainerStyle={{ paddingTop: screenTopPadding(headerShown, insets.top) }}>
        <Text variant="h1">Member pass</Text>

        {view.kind === "loading" ? <ActivityIndicator accessibilityLabel="Checking your membership" /> : null}

        {view.kind === "off" ? (
          <Card>
            <CardHeader>
              <CardTitle>Memberships aren&apos;t available here</CardTitle>
              <CardDescription>{view.message}</CardDescription>
            </CardHeader>
          </Card>
        ) : null}

        {view.kind === "signed-out" ? (
          <Card>
            <CardHeader>
              <CardTitle>Sign in to show your pass</CardTitle>
              <CardDescription>Your member pass belongs to your Runout account.</CardDescription>
            </CardHeader>
            <CardFooter>
              <Button onPress={() => router.push(ME_ROUTES.signIn)}>
                <Text>Sign in</Text>
              </Button>
            </CardFooter>
          </Card>
        ) : null}

        {view.kind === "unreachable" || view.kind === "missing" ? (
          <Card>
            <CardHeader>
              <CardTitle>{view.kind === "missing" ? "This pass isn't in your memberships" : "You're offline"}</CardTitle>
              <CardDescription>{view.kind === "missing" ? "Open your pass from My memberships, signed in to the account that holds it." : view.message}</CardDescription>
            </CardHeader>
            <CardFooter className="flex-wrap">
              {view.kind === "unreachable" ? (
                <Button disabled={checking} onPress={() => void act.load()}>
                  <Text>Try again</Text>
                </Button>
              ) : null}
              <Button variant="outline" onPress={() => router.push(ME_ROUTES.memberships)}>
                <Text>My memberships</Text>
              </Button>
            </CardFooter>
          </Card>
        ) : null}

        {view.kind === "pass" ? (
          <>
            {/* Green only while it's a membership that counts now and Runout said so lately. */}
            <Card className={cn("border-2", view.pass.member && view.check.fresh ? "border-status-ok" : "border-border")} accessible accessibilityLabel={`${view.pass.headline} at ${view.pass.venue}. ${view.pass.holder}. ${view.pass.plan}. ${view.pass.line}.`}>
              <CardHeader className="gap-1">
                <Text className="font-semibold uppercase tracking-wider text-caption text-muted-foreground">{view.pass.venue}</Text>
                <Text variant="display" className={view.pass.member && view.check.fresh ? "text-status-ok" : "text-muted-foreground"}>
                  {view.pass.headline}
                </Text>
                <Text variant="h2" numberOfLines={2}>
                  {view.pass.holder}
                </Text>
              </CardHeader>
              <CardContent className="gap-3">
                <View className="gap-0.5 rounded-control bg-secondary px-3 py-3">
                  <Text className="font-semibold uppercase tracking-wider text-caption text-muted-foreground">Plan</Text>
                  <Text className="font-semibold text-subhead">{view.pass.plan}</Text>
                  <Text variant="small">{view.pass.line}</Text>
                </View>
                <View className="flex-row items-center gap-3" aria-live="off">
                  <View aria-hidden className={cn("h-3 w-3 rounded-full", Math.floor(now / 1000) % 2 === 0 ? "bg-status-ok" : "bg-edge")} />
                  <View className="flex-1">
                    <Text className="font-bold text-title" accessibilityLabel={`Time now ${clockText(now)}`}>
                      {clockText(now)}
                    </Text>
                    <Text variant="caption">{clockDay(now)}</Text>
                  </View>
                </View>
                <Text variant="small">{view.pass.note}</Text>
              </CardContent>
            </Card>
            <View className={cn("rounded-box border-2 bg-card px-4 py-3", view.check.fresh ? "border-border" : "border-status-caution")} aria-live="polite">
              <Text variant="small">{view.check.words}</Text>
              {view.stale ? <Text variant="caption">{view.stale}</Text> : null}
            </View>
            <Button variant={view.check.fresh ? "outline" : "default"} className="self-start" disabled={checking} onPress={() => void act.load(true)}>
              <Text>{checking ? "Checking" : "Check again"}</Text>
            </Button>
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}
