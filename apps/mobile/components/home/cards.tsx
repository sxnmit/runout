// The Home tab's cards. Each one loads on its own, shows its own loading, empty and error
// states, and sits in a CardBoundary, so one card failing never blanks the others.
// Other screens are opened by path only (router.push("/event/" + id)), never imported.
// v1 look (Dec 24, /tmp/team/design/v1-look.md "Phone home"): each part is a section head over
// one card of hairline rows. Home opens on what's happening (design review 1, fix 1): Next up
// leads as a hero on felt when the phone holds a sign-up, otherwise the soonest event near the
// person does, with the screen's one yellow button. Every event time is the hall's own clock.
// Loading shows grey shapes, empty the table drawing. The welcome is the first-launch sheet only.
import { router, type Href } from "expo-router";
import { LocateFixed, ScanLine } from "lucide-react-native";
import { Component, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { View } from "react-native";
import { EmptyState, ListCard, ListRow, LoadingRows, Num, Overline, SectionHead } from "@/components/pool/bits";
import { TableOutline } from "@/components/pool/table-outline";
import { loadLeaderboard } from "@/components/rankings/calls";
import { LeaderRowItem } from "@/components/rankings/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Text } from "@/components/ui/text";
import { api } from "@/lib/api";
import type { RecentEvent } from "@/lib/recent-events";
import type { SignupCode } from "@/lib/signup-codes";
import { loadLeagues, loadNearYou, loadNextUp, type CardOutcome, type NearYouData, type Place } from "./load.ts";
import { canLocate, locate } from "../../lib/location.ts";
import type { FinderResult } from "@runout/api/venue-finder-contract";
import type { LeaderboardRow } from "@runout/api/rankings";
import { dayLabel, daysUntil, DEFAULT_CITY, distanceLabel, hallStartLabel, localDay, recentShown, recentTitle, STATE_WORDS, timeParts, type NearYouItem, type NextUpItem } from "./model.ts";
import { useCardLoad, type CardLoad } from "./use-home.ts";

const open = (path: string) => router.push(path as Href);

// ---- Shared pieces --------------------------------------------------------------------

/** Keeps one card's crash inside that card. */
export class CardBoundary extends Component<{ title: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <Section title={this.props.title}>
        <ListCard>
          <CardError message="This part of Home couldn't be shown." onRetry={() => this.setState({ failed: false })} />
        </ListCard>
      </Section>
    );
  }
}

/** A Home section: its head, then its one card. */
function Section({ title, action, children }: { title: string; action?: { label: string; spoken?: string; onPress: () => void }; children: ReactNode }) {
  return (
    <View className="gap-2">
      <SectionHead title={title} action={action} />
      {children}
    </View>
  );
}

function CardError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <EmptyState drawing={false} alert title="Couldn't load this" message={message} action={{ label: "Try again", onPress: onRetry }} />;
}

/** The time column of a list row: the clock time on the hall's clock in tabular figures, the day under it. */
function TimeBlock({ iso, now, zone }: { iso: string; now: Date; zone: string }) {
  const parts = timeParts(iso, now, undefined, zone);
  if (!parts) return <View className="w-20" />;
  return (
    <View className="w-20 gap-0.5">
      <Num className="text-body text-foreground" numberOfLines={1} adjustsFontSizeToFit>
        {parts.time}
      </Num>
      <Text variant="caption" numberOfLines={1}>
        {parts.day}
      </Text>
    </View>
  );
}

const joined = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" · ") || null;

// ---- Next up --------------------------------------------------------------------------

const STATE_BADGE: Record<NextUpItem["state"], "live" | "outline" | "ok" | "muted"> = {
  started: "live",
  open: "ok",
  closed: "muted",
  unknown: "muted",
};

/**
 * The phone's sign-ups still to come, the soonest as the hero. `onShows` hears whether the card
 * leads Home (loading or showing events), so Near you takes the hero only when it doesn't.
 */
export function NextUpCard({ codes, onShows }: { codes: SignupCode[]; onShows?: (shows: boolean) => void }) {
  const key = codes.length ? codes.map((c) => c.eventId).join(",") : null;
  const load = useCallback((signal: AbortSignal) => loadNextUp(api, codes, new Date(), signal), [codes]);
  const { load: state, retry } = useCardLoad(key, load);
  const shows = state.status === "loading" || (state.status === "ready" && state.data.length > 0);
  useEffect(() => onShows?.(shows), [shows, onShows]);
  // Nothing saved, or nothing still to come: the card hides itself.
  if (state.status === "idle" || (state.status === "ready" && state.data.length === 0)) return null;
  const today = localDay(new Date());
  const allSignups = { label: "All my sign-ups", onPress: () => open("/me/signups") };
  if (state.status !== "ready") {
    return (
      <Section title="Next up" action={allSignups}>
        <ListCard>
          {state.status === "loading" ? <NextUpLoading /> : <CardError message={state.message} onRetry={retry} />}
        </ListCard>
      </Section>
    );
  }
  const [first, ...rest] = state.data;
  const firstTitle = first.name ?? `Event ${first.eventId}`;
  const firstDay = first.date ? dayLabel(first.date, today) : null;
  const openEvent = (id: string) => open(`/event/${encodeURIComponent(id)}`);
  return (
    <Section title="Next up" action={allSignups}>
      <ListCard>
        {/* The hero: the soonest event on the hall's felt, its one yellow button below the felt. */}
        <View className="gap-3 bg-felt px-4 pb-6 pt-5">
          <View className="flex-row flex-wrap items-center gap-2">
            {firstDay ? <Overline className="text-foreground">{firstDay}</Overline> : null}
            <Badge variant={STATE_BADGE[first.state]}>
              <Text>{STATE_WORDS[first.state]}</Text>
            </Badge>
          </View>
          <Text role="heading" aria-level={3} className="font-bold tracking-tight text-title" numberOfLines={3}>
            {firstTitle}
          </Text>
          <Text className="text-small text-muted-foreground" numberOfLines={2}>
            Signed up as <Text className="text-small font-semibold text-foreground">{first.signedUpAs}</Text>
          </Text>
        </View>
        <View className="px-4 py-4">
          <Button size="lg" onPress={() => openEvent(first.eventId)} accessibilityLabel={`${firstTitle}, open the event`}>
            <Text>{first.state === "started" ? "Follow it live" : "Open the event"}</Text>
          </Button>
        </View>
        {rest.map((item, i) => {
          const title = item.name ?? `Event ${item.eventId}`;
          return (
            <View key={item.eventId} className="border-t border-border">
              <ListRow
                title={title}
                detail={joined(item.date ? dayLabel(item.date, today) : null, STATE_WORDS[item.state], `as ${item.signedUpAs}`)}
                label={`${title}, open the event`}
                onPress={() => openEvent(item.eventId)}
                last={i === rest.length - 1}
              />
            </View>
          );
        })}
      </ListCard>
    </Section>
  );
}

function NextUpLoading() {
  return (
    <View aria-busy aria-label="Loading your sign-ups" role="progressbar">
      <View className="gap-3 bg-felt px-4 pb-6 pt-5">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-7 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
      </View>
      <View className="px-4 py-4">
        <Skeleton className="h-12 w-full" />
      </View>
    </View>
  );
}

// ---- Recent ---------------------------------------------------------------------------

export function RecentCard({ recent, onClear }: { recent: RecentEvent[]; onClear: () => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState(false);
  if (recent.length === 0) return null;
  const today = localDay(new Date());
  const clear = async () => {
    try {
      await onClear();
      setAsking(false);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  };
  const shown = recentShown(recent);
  return (
    <Section title="Recent events" action={asking ? undefined : { label: "Clear", spoken: "Clear recent events", onPress: () => setAsking(true) }}>
      <ListCard>
        {shown.map((e, i) => (
          <ListRow
            key={e.eventId}
            title={recentTitle(e)}
            detail={e.date ? dayLabel(e.date, today) : null}
            label={`${recentTitle(e)}, open the event`}
            onPress={() => open(`/event/${encodeURIComponent(e.eventId)}`)}
            last={i === shown.length - 1 && !asking && !failed}
          />
        ))}
        {failed ? (
          <View className="border-b border-border px-4 py-3">
            <Text role="alert" className="text-small text-status-danger">
              Couldn&apos;t clear the list. Try again.
            </Text>
          </View>
        ) : null}
        {asking ? (
          <View className="gap-3 px-4 py-4">
            <Text variant="small">Clear every recent event from this phone?</Text>
            <View className="flex-row flex-wrap gap-2">
              <Button variant="destructive" size="sm" onPress={clear}>
                <Text>Clear</Text>
              </Button>
              <Button variant="ghost" size="sm" onPress={() => setAsking(false)}>
                <Text>Keep them</Text>
              </Button>
            </View>
          </View>
        ) : null}
      </ListCard>
      <Text variant="caption">Events you opened on this phone. Kept only here.</Text>
    </Section>
  );
}

// ---- Near you -------------------------------------------------------------------------

type Finding = { status: "idle" } | { status: "locating" } | { status: "refused"; message: string };

const LOCATE_WORDS = {
  denied: "Location is off for Runout. Type your city instead.",
  timeout: "Couldn't find where you are in time. Type your city instead.",
  unavailable: "Couldn't find where you are. Type your city instead.",
} as const;

export function NearYouCard({ city, onCity, hero }: { city: string | null; onCity: (raw: string) => Promise<string | null>; hero: boolean }) {
  // A position from Use my location lives only here, for this visit; a typed city is saved.
  // With neither, Near you looks at Runout's home city, so Home opens on real events.
  const [position, setPosition] = useState<{ latitude: number; longitude: number } | null>(null);
  const [changing, setChanging] = useState(false);
  const [typed, setTyped] = useState("");
  const [finding, setFinding] = useState<Finding>({ status: "idle" });
  const shownCity = city ?? DEFAULT_CITY;

  const place: Place | null = useMemo(
    () => (changing ? null : position ? { kind: "near", ...position } : { kind: "city", city: shownCity }),
    [changing, position, shownCity],
  );
  const key = place ? (place.kind === "near" ? `near:${place.latitude},${place.longitude}` : `city:${place.city}`) : null;
  const load = useCallback((signal: AbortSignal) => (place ? loadNearYou(api, place, new Date(), signal) : Promise.resolve({ ok: true as const, data: { items: [], venues: 0 } })), [place]);
  const { load: state, retry } = useCardLoad(key, load);

  const locateMe = async () => {
    setFinding({ status: "locating" });
    const p = await locate();
    if (p.ok) {
      setPosition({ latitude: p.latitude, longitude: p.longitude });
      setChanging(false);
      setFinding({ status: "idle" });
    } else {
      setFinding({ status: "refused", message: LOCATE_WORDS[p.reason] });
    }
  };
  const searchCity = async () => {
    const saved = await onCity(typed);
    if (!saved) {
      setFinding({ status: "refused", message: "Type a city name, such as Toronto." });
      return;
    }
    setPosition(null);
    setChanging(false);
    setFinding({ status: "idle" });
  };

  const where = place?.kind === "near" ? "you" : place?.kind === "city" ? place.city : null;
  // The hero is the soonest event; the list below it carries on from the next one.
  const items = state.status === "ready" ? state.data.items : [];
  const lead = hero && place && state.status !== "error" ? (state.status === "ready" ? (items[0] ?? null) : "loading") : undefined;
  const listed: CardLoad<NearYouData> = state.status === "ready" && hero && items.length > 0 ? { status: "ready", data: { ...state.data, items: items.slice(1) } } : state;
  const halls = state.status === "ready" ? (state.data.halls ?? []) : [];
  return (
    <>
      {lead === "loading" ? <HeroLoading /> : lead ? <NearHero item={lead} /> : lead === null ? <QuietHero where={where as string} /> : null}
      <Section
        title={where ? `Near ${where}` : "Near you"}
        action={
          place
            ? {
                label: "Change",
                spoken: "Change place",
                onPress: () => {
                  setTyped(city ?? "");
                  setChanging(true);
                },
              }
            : undefined
        }
      >
        <ListCard>
          {!place ? <PlacePrompt typed={typed} onType={setTyped} finding={finding} onLocate={locateMe} onSearch={searchCity} onCancel={() => setChanging(false)} /> : null}
          {place ? <NearYouList state={listed} where={where as string} onRetry={retry} afterHero={lead === null ? "quiet" : hero && items.length > 0 ? "after" : null} /> : null}
        </ListCard>
      </Section>
      {place && halls.length > 0 ? <HallsNear halls={halls} /> : null}
    </>
  );
}

/** The soonest event near the person, as Home's hero: on felt, its one yellow button under it. */
function NearHero({ item }: { item: NearYouItem }) {
  const now = new Date();
  const started = Date.parse(item.startsAt) <= now.getTime();
  const when = hallStartLabel(item.startsAt, now, item.timezone);
  const open = item.eventId ? () => router.push(`/event/${encodeURIComponent(item.eventId as string)}` as Href) : () => router.push(`/venues/${encodeURIComponent(item.venueId)}` as Href);
  return (
    <ListCard>
      <View className="gap-3 bg-felt px-4 pb-6 pt-5">
        <View className="flex-row flex-wrap items-center gap-2">
          <Badge variant={started ? "live" : "outline"} className={started ? undefined : "border-foreground"}>
            <Text>{started ? "On now" : "Up next"}</Text>
          </Badge>
          {when ? (
            <Num className="text-small text-foreground" numberOfLines={1}>
              {when}
            </Num>
          ) : null}
        </View>
        <Text role="heading" aria-level={2} className="font-bold tracking-tight text-title" numberOfLines={3}>
          {item.title}
        </Text>
        <Text className="text-small text-foreground opacity-80" numberOfLines={2}>
          {joined(item.venueName, distanceLabel(item.distanceKm) ?? item.city)}
        </Text>
      </View>
      <View className="px-4 py-4">
        <Button size="lg" onPress={open} accessibilityLabel={`${item.title} at ${item.venueName}, ${item.eventId ? "open the event" : "open the hall"}`}>
          <Text>{item.eventId ? (started ? "Follow it live" : "See the event") : "See the hall"}</Text>
        </Button>
      </View>
    </ListCard>
  );
}

/** Nothing posted near the person yet: the hero still leads, with scanning a code as the next step. */
function QuietHero({ where }: { where: string }) {
  return (
    <ListCard>
      <View className="gap-3 overflow-hidden bg-felt px-4 pb-6 pt-5">
        <View className="absolute -right-6 -top-2 opacity-15" pointerEvents="none">
          <TableOutline width={170} tone="ink" />
        </View>
        <Overline className="text-foreground">Tonight</Overline>
        <Text role="heading" aria-level={2} className="font-bold tracking-tight text-title">
          Nothing posted near {where} yet
        </Text>
        <Text className="text-small text-foreground opacity-80">Got a QR code or a link from a tournament director? Scan it to follow the event live.</Text>
      </View>
      <View className="px-4 py-4">
        <Button size="lg" onPress={() => open("/scan")}>
          <Icon as={ScanLine} size={20} className="text-primary-foreground" />
          <Text>Scan a code</Text>
        </Button>
      </View>
    </ListCard>
  );
}

function HeroLoading() {
  return (
    <ListCard aria-busy aria-label="Loading what's on near you" role="progressbar">
      <View className="gap-3 bg-felt px-4 pb-6 pt-5">
        <Skeleton className="h-5 w-24 rounded-full" />
        <Skeleton className="h-7 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
      </View>
      <View className="px-4 py-4">
        <Skeleton className="h-12 w-full" />
      </View>
    </ListCard>
  );
}

/** The nearest halls from the same finder answer: name, distance or city, open now. */
function HallsNear({ halls }: { halls: FinderResult[] }) {
  return (
    <Section title="Halls near you" action={{ label: "See all", spoken: "See all halls", onPress: () => router.navigate("/venues" as Href) }}>
      <ListCard>
        {halls.map((h, i) => {
          const detail = joined(distanceLabel(h.distanceKm) ?? h.city, h.upcomingEvents > 0 ? (h.upcomingEvents === 1 ? "1 event coming up" : `${h.upcomingEvents} events coming up`) : null);
          return (
            <ListRow
              key={h.id}
              title={h.name}
              detail={detail}
              trail={
                <Text className={h.openNow ? "text-small font-semibold text-status-ok" : "text-small text-muted-foreground"} numberOfLines={1}>
                  {h.openNow ? "Open" : "Closed"}
                </Text>
              }
              label={`${h.name}, ${detail ?? ""}, ${h.openNow ? "open now" : "closed now"}, open the hall`}
              onPress={() => open(`/venues/${encodeURIComponent(h.id)}`)}
              last={i === halls.length - 1}
            />
          );
        })}
      </ListCard>
    </Section>
  );
}

function PlacePrompt(props: { typed: string; onType: (s: string) => void; finding: Finding; onLocate: () => void; onSearch: () => void; onCancel: () => void }) {
  const { typed, onType, finding, onLocate, onSearch, onCancel } = props;
  return (
    <View className="gap-3 px-4 py-4">
      <Text variant="muted">See the next events at pool halls near you.</Text>
      {canLocate() ? (
        <Button variant="outline" onPress={onLocate} disabled={finding.status === "locating"} className="self-start">
          <Icon as={LocateFixed} size={18} className="text-primary" />
          <Text>{finding.status === "locating" ? "Finding you…" : "Use my location"}</Text>
        </Button>
      ) : null}
      {finding.status === "refused" ? (
        <Text role="alert" className="text-small text-status-caution">
          {finding.message}
        </Text>
      ) : null}
      <View className="flex-row gap-2">
        <Input
          accessibilityLabel="Your city"
          placeholder="Your city"
          autoCorrect={false}
          autoComplete="off"
          value={typed}
          onChangeText={onType}
          onSubmitEditing={onSearch}
          returnKeyType="search"
          className="flex-1"
        />
        <Button variant="outline" onPress={onSearch} disabled={!typed.trim()}>
          <Text>Search</Text>
        </Button>
      </View>
      <Button variant="ghost" size="sm" className="-ml-3 self-start" onPress={onCancel}>
        <Text className="text-muted-foreground">Cancel</Text>
      </Button>
    </View>
  );
}

/** `afterHero`: "after" when the hero above shows the first event, "quiet" when it says nothing is posted. */
function NearYouList({ state, where, onRetry, afterHero }: { state: CardLoad<NearYouData>; where: string; onRetry: () => void; afterHero: "after" | "quiet" | null }) {
  if (state.status === "idle" || state.status === "loading") return <LoadingRows label="Loading events near you" lead />;
  if (state.status === "error") return <CardError message={state.message} onRetry={onRetry} />;
  const now = new Date();
  if (state.data.items.length === 0 && afterHero === "quiet") {
    return <ListRow title="Browse every event" detail="Events at halls in other cities, and ones you can follow." label="Browse every event" onPress={() => router.navigate("/events")} last />;
  }
  if (state.data.items.length === 0 && afterHero === "after") {
    return (
      <ListRow last dense>
        <Text variant="muted" className="shrink">
          That&apos;s the only event posted near {where} for now.
        </Text>
      </ListRow>
    );
  }
  if (state.data.items.length === 0) {
    return (
      <EmptyState
        title={state.data.venues === 0 ? `No pool halls on Runout near ${where} yet.` : `No events posted at halls near ${where} yet.`}
        message="Try another city, or browse every event."
        action={{ label: "Browse events", onPress: () => router.navigate("/events") }}
      />
    );
  }
  const items = state.data.items;
  return (
    <>
      {items.map((item, i) => (
        <ListRow
          key={item.key}
          lead={<TimeBlock iso={item.startsAt} now={now} zone={item.timezone} />}
          title={item.title}
          detail={joined(item.venueName, distanceLabel(item.distanceKm) ?? item.city)}
          label={`${item.title} at ${item.venueName}, ${hallStartLabel(item.startsAt, now, item.timezone) ?? ""}, open the event`}
          onPress={item.eventId ? () => open(`/event/${encodeURIComponent(item.eventId as string)}`) : undefined}
          last={i === items.length - 1}
        />
      ))}
    </>
  );
}

// ---- Rankings -------------------------------------------------------------------------

/** The overall board's top three: the same public, cached read the Rankings screen makes. */
const RANKINGS_TOP = 3;
const loadTop = async (signal: AbortSignal): Promise<CardOutcome<LeaderboardRow[]>> => {
  const r = await loadLeaderboard(api, { gameType: null, venueId: null, provisional: false }, signal);
  if (r.ok) return { ok: true, data: r.data.rows.slice(0, RANKINGS_TOP) };
  // Rankings not switched on, or no server: nothing to show, not an error.
  if (r.code === "use-legacy" || r.code === "no-server" || r.code === "not-found") return { ok: true, data: [] };
  return { ok: false, message: r.message };
};

export function RankingsCard() {
  const { load: state, retry } = useCardLoad("rankings", loadTop);
  // Nobody ranked yet: the card hides itself.
  if (state.status === "idle" || (state.status === "ready" && state.data.length === 0)) return null;
  return (
    <Section title="Rankings" action={{ label: "See all", spoken: "See all rankings", onPress: () => open("/rankings") }}>
      <ListCard>
        {state.status === "loading" ? <LoadingRows label="Loading the rankings" rows={3} lead /> : null}
        {state.status === "error" ? <CardError message={state.message} onRetry={retry} /> : null}
        {state.status === "ready"
          ? state.data.map((row, i) => (
              <View key={row.playerId} role="listitem">
                <LeaderRowItem row={row} last={i === state.data.length - 1} />
              </View>
            ))
          : null}
      </ListCard>
    </Section>
  );
}

// ---- My leagues -----------------------------------------------------------------------

export function LeaguesCard({ signedIn }: { signedIn: boolean }) {
  const load = useCallback((signal: AbortSignal) => loadLeagues(api, new Date(), signal), []);
  const { load: state, retry } = useCardLoad(signedIn ? "leagues" : null, load);
  // Signed out, or on no team in a season being played: the card hides itself.
  if (state.status === "idle" || (state.status === "ready" && state.data.length === 0)) return null;
  const today = localDay(new Date());
  const soon = state.status === "ready" && state.data.every((m) => (daysUntil(m.playDate, today) ?? 99) < 7);
  return (
    <Section title={soon ? "My leagues this week" : "My leagues"}>
      <ListCard>
        {state.status === "loading" ? <LoadingRows label="Loading your leagues" rows={2} /> : null}
        {state.status === "error" ? <CardError message={state.message} onRetry={retry} /> : null}
        {state.status === "ready"
          ? state.data.map((m, i) => {
              const title = m.opponent ? `${m.teamName} ${m.home ? "vs" : "at"} ${m.opponent}` : `${m.teamName}: bye`;
              const day = dayLabel(m.playDate, today);
              return (
                <ListRow
                  key={m.key}
                  title={title}
                  detail={m.leagueName}
                  trail={
                    day ? (
                      <Text variant="muted" numberOfLines={1} className="max-w-28 text-right">
                        {day}
                      </Text>
                    ) : null
                  }
                  label={joined(title, day, m.leagueName) ?? m.leagueName}
                  last={i === state.data.length - 1}
                />
              );
            })
          : null}
      </ListCard>
    </Section>
  );
}
