// The Events tab (journey H2): upcoming events across halls, near me or in a city, by day.
// Rows with a Runout event show its entry fee and spots left; the spots of the rows on screen
// are read again from /signup (the event page's own read), so they match it. The game filter
// is hidden: events carry no game yet (an open decision).
import type { UpcomingEvent, UpcomingReply } from "@runout/api/upcoming-contract";
import { router } from "expo-router";
import { MapPin } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, RefreshControl, SectionList, View, type ListViewToken } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { EventRow } from "@/components/finder/event-row";
import { fetchSpots, fetchUpcoming, problemOf, spotsCache, WINDOWS, type Search } from "@/components/finder/data";
import { byDay, listContentStyle, noEventsHint, type Spots } from "@/components/finder/format";
import { openingCity, rememberCity } from "@/components/finder/last-city";
import { Choices, SearchPanel } from "@/components/finder/search-panel";
import { Empty, Loading, Problem } from "@/components/finder/states";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { api } from "@/lib/api";
import { deviceStore } from "@/lib/device-store";
import { showsScrollBar } from "@/lib/back";
import { appPath } from "@/lib/links";

type Load = { kind: "idle" } | { kind: "loading" } | { kind: "ready"; reply: UpcomingReply; at: number } | { kind: "error"; message: string };

const phoneZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Toronto";

function whereText(search: Search | null, reply: UpcomingReply): string {
  if (reply.mode === "city") return `in ${reply.city}`;
  return `within ${search?.kind === "near" ? search.radiusKm : 25} km of you`;
}

/** Paste a Runout link to open it: kept from the first Events screen, below the list. */
function OpenByLink() {
  const [input, setInput] = useState("");
  const path = appPath(input);
  const open = () => {
    if (path) router.push(path as never);
  };
  return (
    <View className="gap-2 pt-4">
      <Text variant="label">Have a Runout link?</Text>
      <View className="flex-row gap-2">
        <Input
          className="w-auto flex-1"
          accessibilityLabel="Runout link"
          placeholder="Paste a live or sign-up link"
          autoCapitalize="none"
          autoCorrect={false}
          value={input}
          onChangeText={setInput}
          onSubmitEditing={open}
          returnKeyType="go"
        />
        <Button variant="outline" onPress={open} disabled={!path}>
          <Text>Open</Text>
        </Button>
      </View>
    </View>
  );
}

export default function Events() {
  const insets = useSafeAreaInsets();
  const [search, setSearch] = useState<Search | null>(null);
  const [days, setDays] = useState<number>(30);
  const [load, setLoad] = useState<Load>({ kind: "idle" });
  const [notice, setNotice] = useState<string | null>(null);
  const [spots, setSpots] = useState<Record<string, Spots>>({});
  const [startCity, setStartCity] = useState<string | null>(null);
  const cache = useRef(spotsCache());
  const request = useRef<AbortController | null>(null);

  // `remember` is off for the city the tab opens on, so only a city the person typed is kept.
  const run = useCallback(async (s: Search, d: number, remember = true) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setSearch(s);
    setNotice(null);
    setLoad({ kind: "loading" });
    const r = await fetchUpcoming(api, s, d, Date.now(), controller.signal);
    if (controller.signal.aborted) return;
    if (!r.ok) return setLoad({ kind: "error", message: problemOf(r, "events") });
    cache.current.forget();
    setSpots({});
    setLoad({ kind: "ready", reply: r.data, at: Date.now() });
    if (s.kind === "city" && remember) void rememberCity(deviceStore(), s.city);
  }, []);

  // Open on a city and show what's on at once, as Home does (last searched, Home's city, Toronto).
  useEffect(() => {
    let live = true;
    void openingCity(deviceStore()).then((city) => {
      if (!live) return;
      setStartCity(city);
      void run({ kind: "city", city }, 30, false);
    });
    return () => {
      live = false;
      request.current?.abort();
    };
  }, [run]);

  // The spots of the Runout rows on screen, read fresh from /signup, at most every 30 s per event.
  // SectionList refuses a handler that changes, so this one is made once.
  const onViewable = useCallback(({ viewableItems }: { viewableItems: (ListViewToken & { item: UpcomingEvent | null })[] }) => {
    const ids = viewableItems.map((v) => v.item?.eventId).filter((id): id is string => typeof id === "string");
    for (const id of cache.current.wanted(ids, Date.now())) {
      void fetchSpots(api, id).then((s) => {
        if (s) setSpots((all) => ({ ...all, [id]: s }));
      });
    }
  }, []);

  const sections = useMemo(() => (load.kind === "ready" ? byDay(load.reply.events, load.at, phoneZone()) : []), [load]);
  const busy = load.kind === "loading";

  const header = (
    <View className="gap-4 pb-2">
      <Text variant="h1">Events</Text>
      {startCity !== null ? (
        <SearchPanel
          key={startCity}
          initialCity={startCity}
          busy={busy}
          onSearch={(s) => void run(s, days)}
          onProblem={setNotice}
          summary={WINDOWS.find((w) => w.days === days)?.label ?? `${days} days`}
        >
          <View className="gap-1">
            <Text className="text-caption font-bold uppercase tracking-widest text-muted-foreground">How far ahead</Text>
            <Choices
              label="How far ahead"
              options={WINDOWS.map((w) => ({ value: w.days, label: w.label }))}
              value={days}
              onChange={(d) => {
                setDays(d);
                if (search) void run(search, d);
              }}
              disabled={busy}
            />
          </View>
        </SearchPanel>
      ) : null}
      {notice ? (
        <Text role="alert" className="text-destructive">
          {notice}
        </Text>
      ) : null}
      {load.kind === "ready" ? (
        <Text variant="muted" role="status" aria-live="polite">
          {load.reply.events.length === 1 ? "1 event" : `${load.reply.events.length} events`} {whereText(search, load.reply)}
          {load.reply.truncated ? ", the soonest shown" : ""}
        </Text>
      ) : null}
    </View>
  );

  const footer = (
    <View className="gap-4 pt-2">
      {load.kind === "idle" && startCity !== null ? (
        <Empty title="Find events near you">
          <Text variant="muted">Type a city or tap Near me to see what&apos;s on at the halls around you.</Text>
        </Empty>
      ) : null}
      {load.kind === "loading" ? <Loading label="Finding events" /> : null}
      {load.kind === "error" ? <Problem message={load.message} onRetry={search ? () => void run(search, days) : undefined} /> : null}
      {load.kind === "ready" && load.reply.events.length === 0 ? (
        <Empty title={`Nothing posted ${whereText(search, load.reply)} in the next ${days} days`}>
          <Text variant="muted">{noEventsHint(search?.kind ?? null)}</Text>
        </Empty>
      ) : null}
      <Button variant="outline" className="self-start" onPress={() => router.push("/venues" as never)}>
        <Icon as={MapPin} size={18} />
        <Text>Find a hall</Text>
      </Button>
      <OpenByLink />
    </View>
  );

  // NativeWind doesn't wrap SectionList, so its className props would be dropped: the frame's
  // background is on a View and the content's padding is a style (QA PH6-1).
  return (
    <View className="flex-1 bg-background">
      <SectionList
        style={{ flex: 1 }}
        contentContainerStyle={listContentStyle(insets.top)}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={showsScrollBar(Platform.OS)}
        sections={sections}
        keyExtractor={(e) => e.id}
        ListHeaderComponent={header}
        ListFooterComponent={footer}
        stickySectionHeadersEnabled={false}
        renderSectionHeader={({ section }) => (
          <Text variant="h2" className="pb-2 pt-4">
            {section.title}
          </Text>
        )}
        renderItem={({ item, index, section }) => (
          <EventRow event={item} spots={item.eventId ? spots[item.eventId] : null} first={index === 0} last={index === section.data.length - 1} />
        )}
        onViewableItemsChanged={onViewable}
        viewabilityConfig={{ itemVisiblePercentThreshold: 50 }}
        refreshControl={<RefreshControl refreshing={false} onRefresh={() => (search ? void run(search, days) : undefined)} />}
      />
    </View>
  );
}
