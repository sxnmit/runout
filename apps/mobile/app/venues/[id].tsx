// /venues/<id>: a hall's page (journey V3), the same as the web venue page for the same hall:
// photos, where, contact, hours with open now, tables by size, upcoming events, about. A Runout
// event opens its event screen. GET /api/v1/venue-profiles/:id, with the sign-in token when
// someone is signed in, so a hall's owner sees their hidden hall with the web's note. Below the
// events: the leagues played there (GET /api/v1/leagues/at/:id, 0237, no sign-in) and, when the
// hall's staff linked their venue account, the hall's own leaderboard.
import { TABLE_SIZES, TABLE_SIZE_LABELS, WEEKDAYS } from "@runout/domain/venue-finder";
import type { VenueDetailReply } from "@runout/api/venue-finder-contract";
import { router, useLocalSearchParams } from "expo-router";
import { ChevronLeft, ChevronRight, ExternalLink, Globe, Mail, Phone } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Image, Linking, Pressable, ScrollView, View } from "react-native";
import { Badge } from "@/components/finder/badge";
import { fetchHall } from "@/components/finder/data";
import { fetchHallLeagues, hallLeaguesView, type LeaguesAtHallReply } from "@/components/finder/hall-leagues";
import { HallLeaguesCard, HallRankingsCard } from "@/components/finder/hall-leagues-card";
import { eventWhen, hoursText, safeWebsite, telHref, venueErrorView } from "@/components/finder/format";
import { Loading, Problem } from "@/components/finder/states";
import { HallMemberships } from "@/components/memberships/hall-memberships";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { api, type ApiCall } from "@/lib/api";
import { LINK_HOST } from "@/lib/links";

type Load = { kind: "loading" } | { kind: "ready"; data: VenueDetailReply } | { kind: "error"; message: string; status: number };

function Back() {
  return (
    <Button
      variant="ghost"
      size="sm"
      className="-ml-3 self-start"
      onPress={() => (router.canGoBack() ? router.back() : router.replace("/venues" as never))}
      accessibilityLabel="Back"
    >
      <Icon as={ChevronLeft} size={18} />
      <Text>Find a hall</Text>
    </Button>
  );
}

function Contact({ icon, label, onPress }: { icon: typeof Phone; label: string; onPress: () => void }) {
  return (
    <Button variant="outline" className="self-start" onPress={onPress}>
      <Icon as={icon} size={18} />
      <Text>{label}</Text>
    </Button>
  );
}

/** Opens the web app's page on this phone's browser. */
const openWeb = (path: string) => void Linking.openURL(`https://${LINK_HOST}${path}`);

export default function HallScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const hallId = String(id ?? "");
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [tries, setTries] = useState(0);
  const [leagues, setLeagues] = useState<{ hallId: string; tries: number; call: ApiCall<LeaguesAtHallReply> } | null>(null);
  const [leagueTries, setLeagueTries] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void fetchHallLeagues(api, hallId, controller.signal).then((call) => {
      if (!controller.signal.aborted) setLeagues({ hallId, tries: leagueTries, call });
    });
    return () => controller.abort();
  }, [hallId, leagueTries]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchHall(api, hallId, controller.signal).then((r) => {
      if (controller.signal.aborted) return;
      setLoad(r.ok ? { kind: "ready", data: r.data } : { kind: "error", message: r.message, status: r.status });
    });
    return () => controller.abort();
  }, [hallId, tries]);

  if (load.kind === "loading") {
    return (
      <Screen>
        <Back />
        <Loading label="Loading the hall" />
      </Screen>
    );
  }
  if (load.kind === "error") {
    const view = venueErrorView(load.status);
    return (
      <Screen>
        <Back />
        <Text variant="h1">{view.title}</Text>
        <Problem
          message={load.message}
          onRetry={
            view.retry
              ? () => {
                  setLoad({ kind: "loading" });
                  setTries((n) => n + 1);
                }
              : undefined
          }
        />
      </Screen>
    );
  }

  const { venue: v, events, openNow, canEdit } = load.data;
  // A read for another hall, or from before Try again, is never shown.
  const leaguesView = hallLeaguesView(leagues && leagues.hallId === hallId && leagues.tries === leagueTries ? leagues.call : null);
  const open = (path: string) => router.push(path as never);
  const website = v.website ? safeWebsite(v.website) : null;
  const tables = TABLE_SIZES.filter((s) => v.tables[s] > 0);
  return (
    <Screen>
      <Back />
      <View className="gap-1">
        <Text variant="caption">{v.city}</Text>
        <Text variant="h1">{v.name}</Text>
      </View>
      {v.hidden ? (
        <Card className="border-status-caution">
          <CardContent>
            <Text role="status">This hall is hidden. Only you and Runout admins can see this page.</Text>
          </CardContent>
        </Card>
      ) : null}
      {canEdit ? (
        <Button variant="outline" className="self-start" onPress={() => openWeb(`/venues/manage/${encodeURIComponent(v.id)}`)}>
          <Icon as={ExternalLink} size={18} />
          <Text>Edit this hall on the web</Text>
        </Button>
      ) : null}

      {v.photos.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-3" role="group" aria-label="Photos">
          {v.photos.map((src, i) => (
            <Image
              key={src}
              source={{ uri: src }}
              accessibilityLabel={`${v.name}, photo ${i + 1}`}
              className="h-44 w-64 rounded-box bg-raised"
              resizeMode="cover"
              referrerPolicy="no-referrer"
            />
          ))}
        </ScrollView>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Where</CardTitle>
        </CardHeader>
        <CardContent className="gap-3">
          <Text selectable>
            {v.addressLine}
            {"\n"}
            {[v.city, v.region, v.postalCode].filter(Boolean).join(", ")}
          </Text>
          {v.phone || v.email || website ? (
            <View className="flex-row flex-wrap gap-2">
              {v.phone ? <Contact icon={Phone} label={v.phone} onPress={() => void Linking.openURL(telHref(v.phone))} /> : null}
              {v.email ? <Contact icon={Mail} label={v.email} onPress={() => void Linking.openURL(`mailto:${v.email}`)} /> : null}
              {website ? <Contact icon={Globe} label="Website" onPress={() => void Linking.openURL(website)} /> : null}
            </View>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle>Hours</CardTitle>
          <Badge variant={openNow ? "ok" : "outline"}>
            <Text>{openNow ? "Open now" : "Closed now"}</Text>
          </Badge>
        </CardHeader>
        <CardContent className="gap-2">
          {WEEKDAYS.map((day, i) => (
            <View key={day} className="flex-row justify-between gap-4">
              <Text variant="small">{day}</Text>
              <Text variant="small">{hoursText(v.hours[i] ?? null)}</Text>
            </View>
          ))}
          <Text variant="caption">Times are local to the hall ({v.timezone.replace(/_/g, " ")}).</Text>
        </CardContent>
      </Card>

      {tables.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Tables</CardTitle>
          </CardHeader>
          <CardContent className="gap-1">
            {tables.map((s) => (
              <Text key={s} variant="small">
                {v.tables[s]} x {TABLE_SIZE_LABELS[s]}
              </Text>
            ))}
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Upcoming events</CardTitle>
        </CardHeader>
        <CardContent className="gap-3">
          {events.length === 0 ? (
            <Text variant="muted">Nothing posted yet.</Text>
          ) : (
            events.map((e) => {
              const when = eventWhen(e.startsAt, v.timezone);
              const body = (
                <View className="flex-1 gap-0.5">
                  <Text variant="h3">{e.title}</Text>
                  <Text variant="muted">{when}</Text>
                  {e.note ? <Text variant="small">{e.note}</Text> : null}
                </View>
              );
              return e.eventId ? (
                <Pressable
                  key={e.id}
                  role="link"
                  accessibilityLabel={`${e.title}, ${when}`}
                  accessibilityHint="Opens the event"
                  onPress={() => router.push(`/event/${encodeURIComponent(e.eventId!)}` as never)}
                  className="min-h-11 flex-row items-center gap-2 rounded-control active:bg-accent"
                >
                  {body}
                  <Icon as={ChevronRight} size={18} className="text-muted-foreground" />
                </Pressable>
              ) : (
                <View key={e.id} className="min-h-11 flex-row items-center">
                  {body}
                </View>
              );
            })
          )}
        </CardContent>
      </Card>

      <HallLeaguesCard view={leaguesView} onRetry={() => setLeagueTries((n) => n + 1)} open={open} />
      <HallRankingsCard venueAccountId={v.venueAccountId} name={v.name} open={open} />

      {v.about ? (
        <Card>
          <CardHeader>
            <CardTitle>About</CardTitle>
          </CardHeader>
          <CardContent>
            <Text>{v.about}</Text>
          </CardContent>
        </Card>
      ) : null}

      <HallMemberships venueAccountId={v.venueAccountId} openWeb={openWeb} />
    </Screen>
  );
}
