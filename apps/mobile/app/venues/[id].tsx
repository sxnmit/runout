// /venues/<id>: a hall's page (journey V3), the same as the web venue page for the same hall, in
// the v1 look (Dec 24, design review 1 fix 8): a felt hero with the name, area, open now and table
// count, then the page's one yellow button (tonight's event, else directions). Below it one list
// card split by hairlines: upcoming events (time first, on the hall's clock), tables as felt tiles,
// hours with today marked, memberships, about, where. A Runout event opens its event screen. GET /api/v1/venue-profiles/:id, with the sign-in token when
// someone is signed in, so a hall's owner sees their hidden hall with the web's note.
import { TABLE_SIZES, TABLE_SIZE_LABELS, WEEKDAYS } from "@runout/domain/venue-finder";
import type { VenueDetailReply } from "@runout/api/venue-finder-contract";
import { router, useLocalSearchParams } from "expo-router";
import { ChevronLeft, ChevronRight, ExternalLink, Globe, Mail, MapPin, Phone } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Image, Linking, Platform, Pressable, ScrollView, View } from "react-native";
import { hallDayKey } from "@runout/domain/hall-time";
import { Badge } from "@/components/ui/badge";
import { TableOutline } from "@/components/pool/table-outline";
import { fetchHall } from "@/components/finder/data";
import { eventDay, eventTime, eventWhen, hoursText, safeWebsite, telHref, venueErrorView, weekdayIndexIn } from "@/components/finder/format";
import { Problem } from "@/components/finder/states";
import { ListCard } from "@/components/pool/bits";
import { Skeleton } from "@/components/ui/skeleton";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { LINK_HOST } from "@/lib/links";

type Load = { kind: "loading" } | { kind: "ready"; data: VenueDetailReply; at: number } | { kind: "error"; message: string; status: number };

/**
 * Back to the hall finder, only for a page opened straight from a link. With a screen underneath,
 * the stack header's Back already does it, so this hides rather than showing two backs.
 */
function Back() {
  if (router.canGoBack()) return null;
  return (
    <Button
      variant="ghost"
      size="sm"
      className="-ml-3 self-start"
      onPress={() => router.replace("/venues" as never)}
      accessibilityLabel="Back to find a hall"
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

/** One part of the hall's list card: a subhead, then its rows, a hairline above all but the first. */
function Part({ title, aside, first = false, children }: { title: string; aside?: React.ReactNode; first?: boolean; children: React.ReactNode }) {
  return (
    <View className={cn("gap-3 px-4 py-4", !first && "border-t border-border")}>
      <View className="flex-row items-center justify-between gap-3">
        <Text variant="h2">{title}</Text>
        {aside}
      </View>
      {children}
    </View>
  );
}

/** Open now in green; closed in muted text with no border, so it never shouts. */
function OpenTag({ open, onFelt = false }: { open: boolean; onFelt?: boolean }) {
  return open ? (
    <Badge variant="ok" className={onFelt ? "bg-background" : undefined}>
      <Text>Open now</Text>
    </Badge>
  ) : (
    <Text className={cn("text-caption font-bold uppercase tracking-wider", onFelt ? "text-foreground opacity-80" : "text-muted-foreground")}>Closed now</Text>
  );
}

/** Grey shapes of the hero and two rows while the hall loads (no spinner, nothing blue). */
function HallLoading() {
  return (
    <View className="gap-6" aria-busy aria-label="Loading the hall" role="progressbar">
      <View className="gap-2 rounded-box bg-felt px-4 py-8">
        <Skeleton className="h-3 w-32 rounded-full" />
        <Skeleton className="h-10 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="mt-2 h-5 w-40 rounded-full" />
      </View>
      <Skeleton className="h-12 w-full" />
      <ListCard>
        {[0, 1].map((i) => (
          <View key={i} className={cn("flex-row gap-3 px-4 py-4", i > 0 && "border-t border-border")}>
            <Skeleton className="h-9 w-20" />
            <View className="flex-1 gap-2">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-3 w-1/3" />
            </View>
          </View>
        ))}
      </ListCard>
    </View>
  );
}

/** The phone's maps app at the hall's address (Apple Maps on iPhone, Google Maps elsewhere). */
function directionsUrl(address: string): string {
  const q = encodeURIComponent(address);
  return Platform.OS === "ios" ? `https://maps.apple.com/?q=${q}` : `https://www.google.com/maps/search/?api=1&query=${q}`;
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
      setLoad(r.ok ? { kind: "ready", data: r.data, at: Date.now() } : { kind: "error", message: r.message, status: r.status });
    });
    return () => controller.abort();
  }, [hallId, tries]);

  if (load.kind === "loading") {
    return (
      <Screen>
        <Back />
        <HallLoading />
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
  const fullAddress = [v.addressLine, v.city, v.region, v.postalCode].filter(Boolean).join(", ");
  // The one yellow button: tonight's Runout event at this hall, else directions to it.
  const todayKey = hallDayKey(load.at, v.timezone);
  const tonight = events.find((e) => e.eventId && hallDayKey(e.startsAt, v.timezone) === todayKey) ?? null;
  return (
    <Screen>
      <Back />
      {/* The hero: the hall on felt, its name the one big thing (v1 look, "the hall at night"). */}
      <View className="overflow-hidden rounded-box bg-felt px-4 py-8">
        <View className="absolute -right-8 -top-4 opacity-15" pointerEvents="none">
          <TableOutline width={200} tone="ink" />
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
            <OpenTag open={openNow} onFelt />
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
      {tonight ? (
        <Button size="lg" onPress={() => router.push(`/event/${encodeURIComponent(tonight.eventId!)}` as never)} accessibilityLabel={`See tonight's event, ${tonight.title}`}>
          <Text>See tonight&apos;s event</Text>
        </Button>
      ) : fullAddress ? (
        <Button size="lg" onPress={() => void Linking.openURL(directionsUrl(`${v.name}, ${fullAddress}`))}>
          <Icon as={MapPin} size={20} className="text-primary-foreground" />
          <Text>Get directions</Text>
        </Button>
      ) : null}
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

      <ListCard>
        <Part title="Upcoming events" first>
          {events.length === 0 ? (
            <Text variant="muted">Nothing posted yet. Check back soon.</Text>
          ) : (
            <View>
              {events.map((e, i) => {
                const when = eventWhen(e.startsAt, v.timezone);
                const edge = i > 0 ? "border-t border-border" : "";
                // The time leads the row, like a fixture list, on the hall's own clock.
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
                    <Icon as={ChevronRight} size={18} className="mt-1 text-muted-foreground" />
                  </Pressable>
                ) : (
                  <View key={e.id} className={cn("min-h-14 flex-row items-start gap-3 py-3", edge)} accessible accessibilityLabel={`${e.title}, ${when}`}>
                    {body}
                  </View>
                );
              })}
            </View>
          )}
        </Part>

        {tables.length > 0 ? (
          <Part title="Tables">
            <View className="flex-row flex-wrap gap-2">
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
            </View>
          </Part>
        ) : null}

        <Part title="Hours" aside={<OpenTag open={openNow} />}>
          <View className="gap-2">
            {WEEKDAYS.map((day, i) => {
              const isToday = i === today;
              return (
                <View key={day} className="flex-row items-center justify-between gap-4" accessibilityLabel={isToday ? `${day}, today, ${hoursText(v.hours[i] ?? null, v.timezone)}` : undefined}>
                  <View className="flex-row items-center gap-2">
                    <View className={cn("h-1.5 w-1.5 rounded-full", isToday ? "bg-foreground" : "bg-transparent")} />
                    <Text variant="small" className={isToday ? "font-semibold text-foreground" : "text-muted-foreground"}>
                      {day}
                    </Text>
                  </View>
                  <Text variant="small" className={cn("tabular-nums", isToday ? "font-semibold text-foreground" : "text-muted-foreground")}>
                    {hoursText(v.hours[i] ?? null, v.timezone)}
                  </Text>
                </View>
              );
            })}
            <Text variant="caption">Times are local to the hall ({v.timezone.replace(/_/g, " ")}).</Text>
          </View>
        </Part>

        <Part title="Memberships">
          <Text variant="muted">Membership plans are on the Runout website for now.</Text>
          <Button variant="outline" className="self-start" onPress={() => openWeb("/memberships")}>
            <Icon as={ExternalLink} size={18} />
            <Text>Memberships on the web</Text>
          </Button>
        </Part>

        {v.about ? (
          <Part title="About">
            <Text className="text-muted-foreground">{v.about}</Text>
          </Part>
        ) : null}

        <Part title="Where">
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
        </Part>
      </ListCard>
    </Screen>
  );
}
