// The Home tab's cards. Each one loads on its own, shows its own loading, empty and error
// states, and sits in a CardBoundary, so one card failing never blanks the others.
// Other screens are opened by path only (router.push("/event/" + id)), never imported.
import { router, type Href } from "expo-router";
import { ChevronRight, LocateFixed } from "lucide-react-native";
import { Component, useCallback, useMemo, useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { formatStartTime } from "@runout/domain/start-time";
import { api } from "@/lib/api";
import type { RecentEvent } from "@/lib/recent-events";
import type { SignupCode } from "@/lib/signup-codes";
import { loadLeagues, loadNearYou, loadNextUp, type Place } from "./load.ts";
import { canLocate, locate } from "../../lib/location.ts";
import { dayLabel, daysUntil, distanceLabel, localDay, recentShown, recentTitle, STATE_WORDS, whenLabel, type NearYouItem } from "./model.ts";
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
      <Card>
        <CardHeader>
          <CardTitle>{this.props.title}</CardTitle>
        </CardHeader>
        <CardError message="This part of Home couldn't be shown." onRetry={() => this.setState({ failed: false })} />
      </Card>
    );
  }
}

function CardLoading({ what }: { what: string }) {
  return (
    <CardContent aria-busy>
      <Text variant="muted">Loading {what}…</Text>
    </CardContent>
  );
}

function CardError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <CardContent className="gap-3">
      <Text role="alert" className="text-status-danger text-small">
        {message}
      </Text>
      <Button variant="outline" size="sm" onPress={onRetry} className="self-start">
        <Text>Try again</Text>
      </Button>
    </CardContent>
  );
}

/** One tappable line in a card: a title, a line under it and a chevron. */
function Row({ title, detail, extra, onPress, label }: { title: string; detail?: string | null; extra?: string | null; onPress?: () => void; label: string }) {
  const body = (
    <>
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="font-semibold text-body" numberOfLines={2}>
          {title}
        </Text>
        {detail ? <Text variant="muted">{detail}</Text> : null}
        {extra ? <Text variant="caption">{extra}</Text> : null}
      </View>
      {onPress ? <Icon as={ChevronRight} size={20} className="text-muted-foreground" /> : null}
    </>
  );
  if (!onPress) return <View className="min-h-11 flex-row items-center gap-3 py-2">{body}</View>;
  return (
    <Pressable onPress={onPress} role="link" accessibilityLabel={label} className="min-h-11 flex-row items-center gap-3 rounded-control py-2 active:bg-accent">
      {body}
    </Pressable>
  );
}

const joined = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" · ") || null;

// ---- Welcome --------------------------------------------------------------------------

export function WelcomeCard() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Welcome to Runout</CardTitle>
        <CardDescription>Follow a tournament live, sign up for one, and find events at halls near you.</CardDescription>
      </CardHeader>
      <CardContent>
        <Text variant="muted">Got a link or a QR code from a tournament director? Open it, or scan the code at the hall.</Text>
      </CardContent>
      <CardFooter className="flex-wrap">
        <Button onPress={() => open("/scan")}>
          <Text>Scan a code</Text>
        </Button>
        <Button variant="outline" onPress={() => router.navigate("/events")}>
          <Text>Find an event</Text>
        </Button>
      </CardFooter>
    </Card>
  );
}

// ---- Next up --------------------------------------------------------------------------

export function NextUpCard({ codes }: { codes: SignupCode[] }) {
  const key = codes.length ? codes.map((c) => c.eventId).join(",") : null;
  const load = useCallback((signal: AbortSignal) => loadNextUp(api, codes, new Date(), signal), [codes]);
  const { load: state, retry } = useCardLoad(key, load);
  // Nothing saved, or nothing still to come: the card hides itself.
  if (state.status === "idle" || (state.status === "ready" && state.data.length === 0)) return null;
  const today = localDay(new Date());
  return (
    <Card>
      <CardHeader>
        <CardTitle>Next up</CardTitle>
      </CardHeader>
      {state.status === "loading" ? <CardLoading what="your sign-ups" /> : null}
      {state.status === "error" ? <CardError message={state.message} onRetry={retry} /> : null}
      {state.status === "ready" ? (
        <CardContent className="gap-1">
          {state.data.map((item) => {
            const title = item.name ?? `Event ${item.eventId}`;
            return (
              <Row
                key={item.eventId}
                title={title}
                detail={joined(item.date ? dayLabel(item.date, today) : null, formatStartTime(item.startTime) || null, STATE_WORDS[item.state])}
                extra={`Signed up as ${item.signedUpAs}`}
                label={`${title}, open the event`}
                onPress={() => open(`/event/${encodeURIComponent(item.eventId)}`)}
              />
            );
          })}
        </CardContent>
      ) : null}
      <CardFooter>
        <Button variant="link" size="sm" onPress={() => open("/me/signups")} className="px-0">
          <Text>All my sign-ups</Text>
        </Button>
      </CardFooter>
    </Card>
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
  return (
    <Card>
      <CardHeader>
        <CardTitle>Recent events</CardTitle>
        <CardDescription>Events you opened on this phone. Kept only here.</CardDescription>
      </CardHeader>
      <CardContent className="gap-1">
        {recentShown(recent).map((e) => (
          <Row
            key={e.eventId}
            title={recentTitle(e)}
            detail={e.date ? dayLabel(e.date, today) : null}
            label={`${recentTitle(e)}, open the event`}
            onPress={() => open(`/event/${encodeURIComponent(e.eventId)}`)}
          />
        ))}
      </CardContent>
      {failed ? (
        <CardContent>
          <Text role="alert" className="text-status-danger text-small">
            Couldn&apos;t clear the list. Try again.
          </Text>
        </CardContent>
      ) : null}
      <CardFooter className="flex-wrap">
        {asking ? (
          <>
            <Text variant="small" className="w-full">
              Clear every recent event from this phone?
            </Text>
            <Button variant="destructive" size="sm" onPress={clear}>
              <Text>Clear</Text>
            </Button>
            <Button variant="ghost" size="sm" onPress={() => setAsking(false)}>
              <Text>Keep them</Text>
            </Button>
          </>
        ) : (
          <Button variant="ghost" size="sm" onPress={() => setAsking(true)} className="px-0">
            <Text>Clear recent events</Text>
          </Button>
        )}
      </CardFooter>
    </Card>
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
    <Card>
      <CardHeader>
        <CardTitle>{where ? `Near ${where}` : "Near you"}</CardTitle>
        {!place ? <CardDescription>See the next events at pool halls near you.</CardDescription> : null}
      </CardHeader>
      {!place ? <PlacePrompt typed={typed} onType={setTyped} finding={finding} onLocate={locateMe} onSearch={searchCity} /> : null}
      {place ? <NearYouList state={state} where={where as string} onRetry={retry} /> : null}
      {place ? (
        <CardFooter className="flex-wrap">
          <Button
            variant="ghost"
            size="sm"
            className="px-0"
            onPress={() => {
              setTyped(city ?? "");
              setChanging(true);
            }}
          >
            <Text>Change place</Text>
          </Button>
        </CardFooter>
      ) : null}
    </Card>
  );
}

function PlacePrompt(props: { typed: string; onType: (s: string) => void; finding: Finding; onLocate: () => void; onSearch: () => void }) {
  const { typed, onType, finding, onLocate, onSearch } = props;
  return (
    <CardContent className="gap-3">
      {canLocate() ? (
        <Button variant="outline" onPress={onLocate} disabled={finding.status === "locating"} className="self-start">
          <Icon as={LocateFixed} size={18} />
          <Text>{finding.status === "locating" ? "Finding you…" : "Use my location"}</Text>
        </Button>
      ) : null}
      {finding.status === "refused" ? (
        <Text role="alert" className="text-status-caution text-small">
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
    </CardContent>
  );
}

function NearYouList({ state, where, onRetry }: { state: CardLoad<{ items: NearYouItem[]; venues: number }>; where: string; onRetry: () => void }) {
  if (state.status === "idle" || state.status === "loading") return <CardLoading what="events near you" />;
  if (state.status === "error") return <CardError message={state.message} onRetry={onRetry} />;
  const now = new Date();
  if (state.data.items.length === 0) {
    return (
      <CardContent className="gap-3">
        <Text variant="muted">
          {state.data.venues === 0 ? `No pool halls on Runout near ${where} yet.` : `No events posted at halls near ${where} yet.`}
        </Text>
        <Button variant="outline" size="sm" onPress={() => router.navigate("/events")} className="self-start">
          <Text>Browse events</Text>
        </Button>
      </CardContent>
    );
  }
  return (
    <CardContent className="gap-1">
      {state.data.items.map((item) => (
        <Row
          key={item.key}
          title={item.title}
          detail={whenLabel(item.startsAt, now)}
          extra={joined(item.venueName, item.city, distanceLabel(item.distanceKm))}
          label={`${item.title} at ${item.venueName}, open the event`}
          onPress={item.eventId ? () => open(`/event/${encodeURIComponent(item.eventId as string)}`) : undefined}
        />
      ))}
    </CardContent>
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
    <Card>
      <CardHeader>
        <CardTitle>{soon ? "My leagues this week" : "My leagues"}</CardTitle>
      </CardHeader>
      {state.status === "loading" ? <CardLoading what="your leagues" /> : null}
      {state.status === "error" ? <CardError message={state.message} onRetry={retry} /> : null}
      {state.status === "ready" ? (
        <CardContent className="gap-1">
          {state.data.map((m) => (
            <Row
              key={m.key}
              title={m.opponent ? `${m.teamName} ${m.home ? "vs" : "at"} ${m.opponent}` : `${m.teamName}: bye`}
              detail={joined(dayLabel(m.playDate, today), m.leagueName)}
              label={m.leagueName}
            />
          ))}
        </CardContent>
      ) : null}
    </Card>
  );
}
