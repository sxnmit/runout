// /venues/<id>: a hall's page (journey V3), the same as the web venue page for the same hall, in
// the v1 look (Dec 24): a felt hero with the name, area, open now and table count; then upcoming
// events (time first), memberships, about, tables as felt tiles, hours with today marked, where. A Runout
// event opens its event screen. GET /api/v1/venue-profiles/:id, with the sign-in token when
// someone is signed in, so a hall's owner sees their hidden hall with the web's note.
import { TABLE_SIZES, TABLE_SIZE_LABELS, WEEKDAYS } from "@runout/domain/venue-finder";
import type { VenueDetailReply } from "@runout/api/venue-finder-contract";
import { router, useLocalSearchParams } from "expo-router";
import { ChevronLeft, ChevronRight, ExternalLink, Globe, Mail, Phone } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Image, Linking, Pressable, ScrollView, View } from "react-native";
import Svg, { Circle, Rect } from "react-native-svg";
import kit from "@runout/ui/kit.json";
import { Badge } from "@/components/finder/badge";
import { fetchHall } from "@/components/finder/data";
import { eventDay, eventTime, eventWhen, hoursText, safeWebsite, telHref, venueErrorView, weekdayIndexIn } from "@/components/finder/format";
import { Loading, Problem } from "@/components/finder/states";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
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
    <Button variant="outline" className="max-w-full self-start" onPress={onPress}>
      <Icon as={icon} size={18} />
      <Text className="shrink">{label}</Text>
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
  const website = v.website ? safeWebsite(v.website) : null;
  const tables = TABLE_SIZES.filter((s) => v.tables[s] > 0);
  const tableCount = tables.reduce((n, s) => n + v.tables[s], 0);
  const today = weekdayIndexIn(v.timezone);
  const area = [v.city, v.region].filter(Boolean).join(", ");
  return (
    <Screen>
      <Back />
      {/* The hero: the hall on felt, its name the one big thing (v1 look, "the hall at night"). */}
      <View className="overflow-hidden rounded-box bg-felt px-4 py-8">
        <View className="absolute -right-8 -top-4 opacity-15" pointerEvents="none">
          <TableOutline width={200} />
        </View>
        <View className="gap-2">
          <Text variant="caption" className="font-bold uppercase tracking-[1px] text-foreground opacity-80">
            Pool hall · {v.city}
          </Text>
          <Text variant="display">{v.name}</Text>
          <Text variant="small" className="text-foreground opacity-80">
            {v.addressLine}
            {area ? `, ${area}` : ""}
          </Text>
          <View className="mt-2 flex-row flex-wrap items-center gap-2">
            <Badge variant={openNow ? "ok" : "outline"} className={openNow ? "bg-background" : "border-foreground bg-background"}>
              <Text className={openNow ? undefined : "text-foreground"}>{openNow ? "Open now" : "Closed now"}</Text>
            </Badge>
            {tableCount > 0 ? (
              <Text variant="small" className="font-semibold tabular-nums text-foreground">
                {tableCount === 1 ? "1 table" : `${tableCount} tables`}
              </Text>
            ) : null}
            {events.length > 0 ? (
              <Text variant="small" className="text-foreground opacity-80">
                · {events.length === 1 ? "1 event coming up" : `${events.length} events coming up`}
              </Text>
            ) : null}
          </View>
        </View>
      </View>
      {v.hidden ? (
        <Card className="border-status-caution">
          <CardContent>
            <Text role="status">This hall is hidden. Only you and Runout admins can see this page.</Text>
          </CardContent>
        </Card>
      ) : null}
      {canEdit ? (
        <Button variant="outline" size="sm" className="self-start" onPress={() => openWeb(`/venues/manage/${encodeURIComponent(v.id)}`)}>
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
          <CardTitle>Upcoming events</CardTitle>
        </CardHeader>
        <CardContent>
          {events.length === 0 ? (
            <Text variant="muted">Nothing posted yet. Check back soon.</Text>
          ) : (
            events.map((e, i) => {
              const when = eventWhen(e.startsAt, v.timezone);
              const edge = i > 0 ? "border-t border-border" : "";
              // The time leads the row, like a fixture list.
              const body = (
                <>
                  <View className="w-24 shrink-0">
                    <Text variant="caption" className="font-semibold">
                      {eventDay(e.startsAt, v.timezone)}
                    </Text>
                    <Text className="font-semibold tabular-nums">{eventTime(e.startsAt, v.timezone)}</Text>
                  </View>
                  <View className="flex-1 gap-0.5">
                    <Text variant="h3">{e.title}</Text>
                    {e.note ? <Text variant="muted">{e.note}</Text> : null}
                  </View>
                </>
              );
              return e.eventId ? (
                <Pressable
                  key={e.id}
                  role="link"
                  accessibilityLabel={`${e.title}, ${when}`}
                  accessibilityHint="Opens the event"
                  onPress={() => router.push(`/event/${encodeURIComponent(e.eventId!)}` as never)}
                  className={cn("min-h-14 flex-row items-start gap-3 py-3 active:bg-raised", edge)}
                >
                  {body}
                  <Icon as={ChevronRight} size={18} className="mt-1 text-primary" />
                </Pressable>
              ) : (
                <View key={e.id} className={cn("min-h-14 flex-row items-start gap-3 py-3", edge)} accessible accessibilityLabel={`${e.title}, ${when}`}>
                  {body}
                </View>
              );
            })
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Memberships</CardTitle>
        </CardHeader>
        <CardContent className="gap-3">
          <Text variant="muted">Membership plans are on the Runout website for now.</Text>
          <Button variant="outline" className="self-start" onPress={() => openWeb("/memberships")}>
            <Icon as={ExternalLink} size={18} />
            <Text>Memberships on the web</Text>
          </Button>
        </CardContent>
      </Card>

      {v.about ? (
        <Card>
          <CardHeader>
            <CardTitle>About</CardTitle>
          </CardHeader>
          <CardContent>
            <Text className="text-muted-foreground">{v.about}</Text>
          </CardContent>
        </Card>
      ) : null}

      {tables.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Tables</CardTitle>
          </CardHeader>
          <CardContent className="flex-row flex-wrap gap-2">
            {tables.map((s) => (
              <View key={s} className="min-w-[47%] flex-1 gap-0.5 rounded-control bg-felt px-3 py-3" accessible accessibilityLabel={`${v.tables[s]} ${TABLE_SIZE_LABELS[s]} ${v.tables[s] === 1 ? "table" : "tables"}`}>
                <Text variant="h1" className="tabular-nums">
                  {v.tables[s]}
                </Text>
                <Text variant="small" className="text-foreground opacity-80">
                  {TABLE_SIZE_LABELS[s]} {v.tables[s] === 1 ? "table" : "tables"}
                </Text>
              </View>
            ))}
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle>Hours</CardTitle>
          <Badge variant={openNow ? "ok" : "outline"}>
            <Text>{openNow ? "Open now" : "Closed now"}</Text>
          </Badge>
        </CardHeader>
        <CardContent className="gap-2">
          {WEEKDAYS.map((day, i) => {
            const isToday = i === today;
            return (
              <View key={day} className="flex-row items-center justify-between gap-4" accessibilityLabel={isToday ? `${day}, today, ${hoursText(v.hours[i] ?? null)}` : undefined}>
                <View className="flex-row items-center gap-2">
                  <View className={cn("h-1.5 w-1.5 rounded-full", isToday ? "bg-primary" : "bg-transparent")} />
                  <Text variant="small" className={isToday ? "font-semibold text-foreground" : "text-muted-foreground"}>
                    {day}
                  </Text>
                </View>
                <Text variant="small" className={cn("tabular-nums", isToday ? "font-semibold text-foreground" : "text-muted-foreground")}>
                  {hoursText(v.hours[i] ?? null)}
                </Text>
              </View>
            );
          })}
          <Text variant="caption">Times are local to the hall ({v.timezone.replace(/_/g, " ")}).</Text>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Where</CardTitle>
        </CardHeader>
        <CardContent className="gap-3">
          <Text selectable>
            {v.addressLine}
            {"\n"}
            <Text className="text-muted-foreground">{[v.city, v.region, v.postalCode].filter(Boolean).join(", ")}</Text>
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
    </Screen>
  );
}

/** A pool table seen from above (rails and six pockets) in ink, faint behind the hall's name. Decoration only. */
function TableOutline({ width }: { width: number }) {
  return (
    <Svg viewBox="0 0 220 120" width={width} height={(width * 120) / 220} fill="none" stroke={kit.color.ink} strokeWidth={3} aria-hidden>
      <Rect x={10} y={10} width={200} height={100} rx={10} />
      <Rect x={22} y={22} width={176} height={76} rx={2} />
      {POCKETS.map(([cx, cy]) => (
        <Circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={6} fill={kit.color.ink} />
      ))}
      <Circle cx={160} cy={60} r={5} />
    </Svg>
  );
}

const POCKETS = [
  [16, 16],
  [110, 13],
  [204, 16],
  [16, 104],
  [110, 107],
  [204, 104],
] as const;
