// /venues/manage: Your venues. The venue accounts the signed-in person works at (staff,
// invites, plans and members) and the hall pages they own (the public listing). Opened from
// the Me tab, which shows the row only to someone with a venue, a hall page or an invite
// waiting on this phone. The reads and rules are lib/hall-tools/hub.ts; this lays them out.
// Making a new venue or hall page stays on the web for now (the screen says where).
import { router, useFocusEffect } from "expo-router";
import { ExternalLink } from "lucide-react-native";
import { use, useCallback, useState } from "react";
import { Linking, RefreshControl, ScrollView, View } from "react-native";
import { HeaderShownContext } from "expo-router/react-navigation";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { NotReady, OpenRow, Section, Stale, VenueBall } from "@/components/hall-tools/parts";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { screenTopPadding } from "@/lib/back";
import { deviceStore } from "@/lib/device-store";
import { HALL_ROUTES } from "@/lib/hall-tools/common";
import { createHub, type HubState } from "@/lib/hall-tools/hub";
import { waitingInvite } from "@/lib/hall-tools/invite";
import { hallDeps, useHall } from "@/lib/hall-tools/use-hall";
import { webUrl } from "@/lib/links";

const openWeb = (path: string) => void Linking.openURL(webUrl(path));

export default function YourVenues() {
  const insets = useSafeAreaInsets();
  const headerShown = use(HeaderShownContext);
  const { state, act } = useHall<HubState, ReturnType<typeof createHub>>((emit) => createHub(hallDeps(), emit));
  const [invited, setInvited] = useState(false);
  useFocusEffect(
    useCallback(() => {
      let live = true;
      void waitingInvite(deviceStore(), Date.now()).then((t) => {
        if (live) setInvited(t !== null);
      });
      return () => {
        live = false;
      };
    }, []),
  );
  const { load } = state;
  const open = (href: string) => router.push(href as never);

  return (
    <View className="flex-1 bg-background">
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-6 px-4 pb-8"
        contentContainerStyle={{ paddingTop: screenTopPadding(headerShown, insets.top) }}
        refreshControl={load.kind === "ready" ? <RefreshControl refreshing={state.refreshing} onRefresh={() => void act.load(true)} /> : undefined}
      >
        <View className="gap-1">
          <Text variant="h1">Your venues</Text>
          <Text variant="muted">The venues you work at and the hall pages you run.</Text>
        </View>

        {invited ? (
          <Card className="border-status-caution">
            <CardHeader>
              <CardTitle>A venue invited you to its staff</CardTitle>
              <CardDescription>The invite waits on this phone for a day.</CardDescription>
            </CardHeader>
            <CardContent>
              <Button className="self-start" onPress={() => open(HALL_ROUTES.invite)}>
                <Text>See the invite</Text>
              </Button>
            </CardContent>
          </Card>
        ) : null}

        {load.kind !== "ready" ? (
          <NotReady load={load} what="your venues" onRetry={() => void act.load()} />
        ) : (
          <>
            <Stale text={load.stale} />
            <Section title="Venues you work at" detail="Staff, invites, membership plans and members.">
              {load.data.accountsProblem ? <Text role="alert">{load.data.accountsProblem}</Text> : null}
              {load.data.accounts.length === 0 && !load.data.accountsProblem ? (
                <Text variant="muted">None yet. Open the invite link a venue sent you to join its staff.</Text>
              ) : null}
              {load.data.accounts.map((a) => (
                <OpenRow
                  key={a.venueId}
                  title={a.name}
                  detail={a.role === "staff" ? "Staff list and members" : "Staff, invites, plans and members"}
                  pill={a.roleLabel}
                  mark={<VenueBall name={a.name} tone={a.role === "staff" ? "work" : "run"} />}
                  onPress={() => open(a.href)}
                />
              ))}
            </Section>

            <Section title="Hall pages" detail="What players see when they find your hall.">
              {load.data.hallsProblem ? <Text role="alert">{load.data.hallsProblem}</Text> : null}
              {load.data.halls.length === 0 && !load.data.hallsProblem ? <Text variant="muted">You don&apos;t run a hall page.</Text> : null}
              {load.data.halls.map((h) => (
                <OpenRow
                  key={h.id}
                  title={h.name}
                  detail={h.city ? `${h.city} · ${h.status}` : h.status}
                  mark={<VenueBall name={h.name} tone={h.hidden ? "off" : "run"} />}
                  onPress={() => open(h.href)}
                />
              ))}
            </Section>

            <Card>
              <CardContent className="gap-3">
                <Text variant="muted">Making a new venue or listing a new hall page happens on the Runout website.</Text>
                <Button variant="outline" className="self-start" onPress={() => openWeb("/account/venues")}>
                  <Icon as={ExternalLink} size={18} />
                  <Text>Open on the web</Text>
                </Button>
              </CardContent>
            </Card>
          </>
        )}
      </ScrollView>
    </View>
  );
}
