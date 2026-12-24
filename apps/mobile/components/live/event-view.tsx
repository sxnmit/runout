// One event on the phone: banners, the info header, the followed player and the four live
// tabs, kept up to date by useLiveEvent while the app is on screen.
import { router } from "expo-router";
import { useState } from "react";
import { Linking, View } from "react-native";
import { Text } from "@/components/ui/text";
import { apiBaseFromEnv } from "@/lib/api";
import { FollowPlayer, FollowStar } from "./follow-card";
import { when } from "./format";
import { InfoHeader } from "./info-header";
import { defaultTab, eventBanners, info, memberLine, noCopy, offlineBanner, TABS, type Tab } from "./model";
import { EmptyState, LoadingScreen } from "@/components/pool/bits";
import { Banner, Empty, TabBar } from "./parts";
import { DrawTab, PayoutsTab, StandingsTab, TablesTab } from "./tabs";
import { canReadEvents, useEventPrice, useLiveEvent } from "./use-live-event";

const webBase = apiBaseFromEnv();

export function EventView({ id }: { id: string }) {
  const snap = useLiveEvent(id);
  const [chosen, setChosen] = useState<Tab | null>(null);
  const [picking, setPicking] = useState(false);
  const t = snap.event?.kind === "lives" ? snap.event.t : null;
  const price = useEventPrice(id, t?.entryFee ?? snap.summary?.entryFee ?? null);

  if (!canReadEvents) return <Empty text="Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY in apps/mobile/.env." />;
  if (snap.load === "deleted") {
    return <EmptyState title="This event no longer exists" message="The host deleted it. If you were expecting to play, check with them." />;
  }
  if (snap.event?.kind === "team") return <TeamEvent id={id} name={snap.event.name} />;

  // The clock of the latest poll: it moves every few seconds while the screen is open, and
  // reading it from the poll keeps this render pure.
  const now = snap.checkedAt;
  const offline = offlineBanner(snap.lastGood, snap.failures, now);
  const header = info(t, snap.summary);
  const member = memberLine(price, t?.entryFee ?? snap.summary?.entryFee ?? 0);

  if (!t) {
    if (snap.summary) {
      // Not published yet, but taking sign-ups: what someone needs to decide (H3).
      return <InfoHeader id={id} info={header} hall={price?.venueName ?? null} member={member} notice={offline?.title ?? null} />;
    }
    const state = noCopy(snap);
    if (state === "not-found") return <NotFound />;
    // Loading shows grey shapes of the real layout, not the word Loading.
    if (state === "loading") return <LoadingScreen label="Loading the event" />;
    return state === "error" ? (
      <Empty text="Couldn't reach Runout" hint="Trying again." />
    ) : state === "unreadable" ? (
      <Empty text="This event can't be shown in the app yet" hint="Open it in a browser." />
    ) : (
      <Empty text="This tournament hasn't been published yet" hint="Check back in a moment." />
    );
  }

  const tab = chosen ?? defaultTab(t);
  // How the event ended stays a card; "may not be up to date" and offline are one caution line
  // under the facts (FotMob keeps the match header to two lines).
  const all = eventBanners(t, now);
  const banners = all.filter((b) => b.kind !== "quiet");
  const notice = offline ? offline.title : all.some((b) => b.kind === "quiet") ? `Last result ${when(t.updatedAt, now)}. May not be up to date.` : null;
  return (
    <View className="gap-5">
      {banners.map((b) => (
        <Banner key={b.kind} banner={b} />
      ))}
      <InfoHeader
        id={id}
        info={header}
        hall={price?.venueName ?? null}
        member={member}
        notice={notice}
        action={t.players.length > 0 ? <FollowStar onPress={() => setPicking(true)} /> : null}
      />
      <FollowPlayer t={t} picking={picking} setPicking={setPicking} />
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
    <EmptyState
      title="We can't find this event"
      message="The link may be wrong, or the director hasn't saved the event yet. Ask them for a new link, or scan the QR code at the hall."
      action={{ label: "Go to Home", onPress: () => router.replace("/"), main: true }}
    />
  );
}

/** Team events are not in the app for v1: say so plainly and offer the web page. */
function TeamEvent({ id, name }: { id: string; name: string }) {
  return (
    <View className="gap-2">
      {name ? <Text variant="h1">{name}</Text> : null}
      <EmptyState
        title="This is a team event"
        message="Open it in a browser for now."
        action={webBase ? { label: "Open in a browser", onPress: () => void Linking.openURL(`${webBase}/live/${encodeURIComponent(id)}`) } : null}
      />
    </View>
  );
}
