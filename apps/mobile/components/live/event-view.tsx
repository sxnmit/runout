// One event on the phone: banners, the info header, the followed player and the four live
// tabs, kept up to date by useLiveEvent while the app is on screen. A team event shows its team
// page (DMS8: components/live/team-page.tsx) with the team sign-up form.
import { router } from "expo-router";
import { useState } from "react";
import { Linking, View } from "react-native";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { apiBaseFromEnv } from "@/lib/api";
import { FollowPlayer } from "./follow-card";
import { InfoHeader } from "./info-header";
import { defaultTab, eventBanners, info, memberLine, noCopy, offlineBanner, TABS, type Tab } from "./model";
import { Banner, Empty, TabBar } from "./parts";
import { DrawTab, PayoutsTab, StandingsTab, TablesTab } from "./tabs";
import { TeamPage } from "./team-page";
import { ListingAsk, useMyRecord } from "@/components/rankings/listing-ask";
import { canReadEvents, useEventHall, useEventPrice, useLiveEvent } from "./use-live-event";

const webBase = apiBaseFromEnv();

export function EventView({ id }: { id: string }) {
  const snap = useLiveEvent(id);
  const [chosen, setChosen] = useState<Tab | null>(null);
  const t = snap.event?.kind === "lives" ? snap.event.t : null;
  const price = useEventPrice(id, t?.entryFee ?? snap.summary?.entryFee ?? null);
  const place = useEventHall(id);
  // A finished event's results: ask a signed-in player with a record about public rankings, if not asked yet.
  const finished = t?.status === "done" && !t.cancelled;
  const me = useMyRecord(Boolean(finished));

  if (!canReadEvents) return <Empty text="Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY in apps/mobile/.env." />;
  if (snap.load === "deleted") {
    return (
      <View className="gap-1 py-6" accessibilityLiveRegion="polite">
        <Text variant="h1">This event no longer exists</Text>
        <Text variant="muted">The host deleted it. If you were expecting to play, check with them.</Text>
      </View>
    );
  }
  if (snap.event?.kind === "team") {
    return snap.event.page ? <TeamPage id={id} page={snap.event.page} /> : <TeamEvent id={id} name={snap.event.name} />;
  }

  // The clock of the latest poll: it moves every few seconds while the screen is open, and
  // reading it from the poll keeps this render pure.
  const now = snap.checkedAt;
  const offline = offlineBanner(snap.lastGood, snap.failures, now);
  const header = info(t, snap.summary);
  const member = memberLine(price, t?.entryFee ?? snap.summary?.entryFee ?? 0);

  if (!t) {
    if (snap.summary) {
      // Not published yet, but taking sign-ups: what someone needs to decide (H3).
      return (
        <View className="gap-4">
          {offline && <Banner banner={offline} />}
          <InfoHeader id={id} info={header} hall={price?.venueName ?? null} place={place} member={member} />
        </View>
      );
    }
    const state = noCopy(snap);
    if (state === "not-found") return <NotFound />;
    return (
      <Empty
        text={
          state === "loading"
            ? "Loading the event"
            : state === "error"
              ? "Couldn't reach Runout. Trying again."
              : state === "unreadable"
                ? "This event can't be shown in the app yet. Open it in a browser."
                : "This tournament hasn't been published yet. Check back in a moment."
        }
      />
    );
  }

  const tab = chosen ?? defaultTab(t);
  const banners = [...(offline ? [offline] : []), ...eventBanners(t, now)];
  return (
    <View className="gap-4">
      {banners.map((b) => (
        <Banner key={b.kind} banner={b} />
      ))}
      <InfoHeader id={id} info={header} hall={price?.venueName ?? null} place={place} member={member} />
      {finished && <ListingAsk who={me} moment="results" />}
      <FollowPlayer t={t} />
      <TabBar tabs={TABS} value={tab} onChange={setChosen} />
      {tab === "draw" && <DrawTab t={t} />}
      {tab === "standings" && <StandingsTab t={t} />}
      {tab === "tables" && <TablesTab t={t} />}
      {tab === "payouts" && <PayoutsTab t={t} price={price} />}
    </View>
  );
}

/** An id Runout has no event for (never made, or a mistyped link): say so and offer a way home. */
function NotFound() {
  return (
    <View className="gap-4 py-6" accessibilityLiveRegion="polite">
      <View className="gap-1">
        <Text variant="h1">We can't find this event</Text>
        <Text variant="muted">The link may be wrong, or the director hasn't saved the event yet. Ask them for a new link, or scan the QR code at the hall.</Text>
      </View>
      <Button size="lg" onPress={() => router.replace("/")}>
        <Text>Go to Home</Text>
      </Button>
    </View>
  );
}

/** Team events are not in the app for v1: say so plainly and offer the web page. */
/** A team event whose copy is missing what its page needs (an older or broken copy): the web page has it. */
function TeamEvent({ id, name }: { id: string; name: string }) {
  return (
    <View className="gap-3 py-6">
      {name ? <Text variant="h1">{name}</Text> : null}
      <Text>This team event&apos;s page can&apos;t be shown in the app. Open it in a browser.</Text>
      {webBase && (
        <Button variant="outline" onPress={() => void Linking.openURL(`${webBase}/live/${encodeURIComponent(id)}`)}>
          <Text>Open in a browser</Text>
        </Button>
      )}
    </View>
  );
}
