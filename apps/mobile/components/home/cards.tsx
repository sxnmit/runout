// The Home tab's cards. Each one loads on its own, shows its own loading, empty and error
// states, and sits in a CardBoundary, so one card failing never blanks the others.
// Other screens are opened by path only (router.push("/event/" + id)), never imported.
// v1 look (Dec 24, /tmp/team/design/v1-look.md "Phone home"): each part is a section head over
// one card of hairline rows; Next up leads as a hero on the hall's felt with the screen's one
// yellow button; times sit in a tabular column; loading shows grey rows, empty the table drawing.
import { router, type Href } from "expo-router";
import { LocateFixed, ScanLine } from "lucide-react-native";
import { Component, useCallback, useMemo, useState, type ReactNode } from "react";
import { View } from "react-native";
import { EmptyState, ListCard, ListRow, LoadingRows, Num, Overline, SectionHead } from "@/components/pool/bits";
import { TableOutline } from "@/components/pool/table-outline";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Text } from "@/components/ui/text";
import { api } from "@/lib/api";
import type { RecentEvent } from "@/lib/recent-events";
import type { SignupCode } from "@/lib/signup-codes";
import { loadLeagues, loadNearYou, loadNextUp, type Place } from "./load.ts";
import { canLocate, locate } from "../../lib/location.ts";
import { dayLabel, daysUntil, distanceLabel, localDay, recentShown, recentTitle, STATE_WORDS, timeParts, whenLabel, type NearYouItem, type NextUpItem } from "./model.ts";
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

/** The time column of a list row: the clock time in tabular figures, the day under it. */
function TimeBlock({ iso, now }: { iso: string; now: Date }) {
  const parts = timeParts(iso, now);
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

// ---- Welcome --------------------------------------------------------------------------

export function WelcomeCard() {
  return (
    <Card className="items-center gap-4 px-4 py-8">
      <TableOutline width={140} />
      <View className="items-center gap-2">
        <Text role="heading" aria-level={2} className="text-center font-bold tracking-tight text-title">
          Welcome to Runout
        </Text>
        <Text className="text-center text-body text-muted-foreground">Follow a tournament live, sign up for one, and find events at halls near you.</Text>
      </View>
      <Text variant="muted" className="text-center">
        Got a link or a QR code from a tournament director? Open it, or scan the code at the hall.
      </Text>
      <View className="w-full gap-2">
        <Button size="lg" onPress={() => open("/scan")}>
          <Icon as={ScanLine} size={20} className="text-primary-foreground" />
          <Text>Scan a code</Text>
        </Button>
        <Button variant="outline" size="lg" onPress={() => router.navigate("/events")}>
          <Text>Find an event</Text>
        </Button>
      </View>
    </Card>
  );
}

// ---- Next up --------------------------------------------------------------------------

const STATE_BADGE: Record<NextUpItem["state"], "live" | "outline" | "ok" | "muted"> = {
  started: "live",
  open: "ok",
  closed: "muted",
  unknown: "muted",
};

export function NextUpCard({ codes }: { codes: SignupCode[] }) {
  const key = codes.length ? codes.map((c) => c.eventId).join(",") : null;
  const load = useCallback((signal: AbortSignal) => loadNextUp(api, codes, new Date(), signal), [codes]);
  const { load: state, retry } = useCardLoad(key, load);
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

export function NearYouCard({ city, onCity }: { city: string | null; onCity: (raw: string) => Promise<string | null> }) {
  // A position from Use my location lives only here, for this visit; a typed city is saved.
  const [position, setPosition] = useState<{ latitude: number; longitude: number } | null>(null);
  const [changing, setChanging] = useState(false);
  const [typed, setTyped] = useState("");
  const [finding, setFinding] = useState<Finding>({ status: "idle" });

  const place: Place | null = useMemo(
    () => (changing ? null : position ? { kind: "near", ...position } : city ? { kind: "city", city } : null),
    [changing, position, city],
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
  return (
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
        {!place ? <PlacePrompt typed={typed} onType={setTyped} finding={finding} onLocate={locateMe} onSearch={searchCity} /> : null}
        {place ? <NearYouList state={state} where={where as string} onRetry={retry} /> : null}
      </ListCard>
    </Section>
  );
}

function PlacePrompt(props: { typed: string; onType: (s: string) => void; finding: Finding; onLocate: () => void; onSearch: () => void }) {
  const { typed, onType, finding, onLocate, onSearch } = props;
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
    </View>
  );
}

function NearYouList({ state, where, onRetry }: { state: CardLoad<{ items: NearYouItem[]; venues: number }>; where: string; onRetry: () => void }) {
  if (state.status === "idle" || state.status === "loading") return <LoadingRows label="Loading events near you" lead />;
  if (state.status === "error") return <CardError message={state.message} onRetry={onRetry} />;
  const now = new Date();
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
          lead={<TimeBlock iso={item.startsAt} now={now} />}
          title={item.title}
          detail={joined(item.venueName, distanceLabel(item.distanceKm) ?? item.city)}
          label={`${item.title} at ${item.venueName}, ${whenLabel(item.startsAt, now) ?? ""}, open the event`}
          onPress={item.eventId ? () => open(`/event/${encodeURIComponent(item.eventId as string)}`) : undefined}
          last={i === items.length - 1}
        />
      ))}
    </>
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
