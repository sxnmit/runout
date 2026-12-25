// "Rate these matches" once the event is finished (lead decision 2026-12-25 06:40 UTC), the web's
// card on the phone: one explicit tap, then a confirm that says ratings will change, sent through
// the rankings desk's own route with the account's sign-in and this copy's director key. Nothing
// rates by itself. The steps and words are @runout/api/rate-event, shared with the web; the calls
// are lib/director/rate-calls.ts. RateCard has no state of its own, so tests press its buttons.
import type { Tournament } from "@runout/domain/engine";
import type { GameType } from "@runout/domain/rating";
import { GAME_CHOICES, START, WORDS, createRateMatches, rateView, type RateMatches as Steps, type RateState, type RateView } from "@runout/api/rate-event";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { api } from "@/lib/api";
import { copyStore } from "@/lib/director/device";
import { rateCalls, rateKv } from "@/lib/director/rate-calls";
import { useSession, type SessionState } from "@/lib/use-session";
import { cn } from "@/lib/utils";

/**
 * Who is signed in, as the card's restart key: null while the sign-in is still being read (the
 * card waits), and a new value whenever someone signs in, out or as someone else. Token
 * refreshes keep the same value, so they don't restart the card.
 */
export const signInKey = (s: SessionState): string | null => (s.status === "loading" ? null : s.status === "in" ? `in:${s.email ?? ""}` : s.status);

export function RateMatches({ t, directorKey }: { t: Tournament; directorKey: string }) {
  // The card's Sign in goes to the account screen and back; this screen stays mounted under it,
  // so the card restarts when the sign-in changes and shows the rate step without a reopen.
  const who = signInKey(useSession());
  const [state, setState] = useState<RateState>(START);
  const [steps, setSteps] = useState<Steps | null>(null);
  // The steps read the copy at each tap, so a result changed since the card opened counts.
  const latest = useRef(t);
  useEffect(() => {
    latest.current = t;
  }, [t]);
  useEffect(() => {
    if (who === null) return;
    const made = createRateMatches({ calls: rateCalls(api), kv: rateKv(copyStore()), eventId: t.id, directorKey, event: () => latest.current }, setState);
    const first = setTimeout(() => {
      // A restart shows "Checking your sign-in" again, not the last sign-in's words.
      setState(START);
      setSteps(made);
      void made.start();
    }, 0);
    return () => {
      clearTimeout(first);
      made.stop();
    };
    // A new copy of the same event keeps the card; the event, its key or who is signed in restarts it.
  }, [t.id, directorKey, who]);
  if (t.status !== "done") return null;
  return <RateCard view={rateView(t, state)} act={steps} gameType={state.gameType} venueId={state.venueId} />;
}

type Act = Pick<Steps, "ask" | "back" | "confirm" | "pickGame" | "pickVenue"> | null;

export function RateCard({ view, act, gameType, venueId }: { view: RateView; act: Act; gameType: GameType | null; venueId: string | null }) {
  const signIn = view.problem === WORDS.signedOut;
  return (
    <Card aria-label="Ratings">
      <CardHeader>
        <CardTitle>Ratings</CardTitle>
        {view.countLine ? <Text variant="muted">{view.countLine}</Text> : null}
      </CardHeader>
      <CardContent className="gap-4">
        {view.alreadyLine ? <Text role="status">{view.alreadyLine}</Text> : null}
        {view.pickVenue ? (
          <Choices
            label="Hall"
            options={view.venues.map((v) => ({ value: v.venueId, label: v.name }))}
            value={venueId}
            off={view.sending}
            onPick={(v) => act?.pickVenue(v)}
          />
        ) : null}
        {view.pickGame ? <Choices label="Game" options={GAME_CHOICES} value={gameType} off={view.sending} onPick={(g) => act?.pickGame(g as GameType)} /> : null}
        {view.problem ? (
          <Text role="status" variant="muted">
            {view.problem}
          </Text>
        ) : null}
        {signIn ? (
          <Button variant="outline" className="self-start" onPress={() => router.push("/account")}>
            <Text>Sign in</Text>
          </Button>
        ) : null}
        {view.confirming || view.sending ? (
          <View role="alertdialog" aria-label="Change the ratings?" className="gap-3">
            <Text>{view.confirmLine}</Text>
            <View className="flex-row flex-wrap gap-2">
              <Button disabled={view.sending} onPress={() => void act?.confirm()}>
                <Text>{view.sending ? WORDS.sending : WORDS.yes}</Text>
              </Button>
              <Button variant="outline" disabled={view.sending} onPress={() => act?.back()}>
                <Text>{WORDS.no}</Text>
              </Button>
            </View>
          </View>
        ) : (
          <Button variant="outline" className="self-start" disabled={!view.canAsk || !act} onPress={() => act?.ask()}>
            <Text>{view.button}</Text>
          </Button>
        )}
        {view.resultLine ? (
          <Text role={view.resultOk ? "status" : "alert"} className={cn("text-small", !view.resultOk && "font-semibold text-status-caution")}>
            {view.resultLine}
          </Text>
        ) : null}
      </CardContent>
    </Card>
  );
}

/** One pick, one tap each, like the finish screen's Picker. */
function Choices({ label, options, value, off, onPick }: { label: string; options: { value: string; label: string }[]; value: string | null; off: boolean; onPick: (v: string) => void }) {
  return (
    <View className="gap-2" role="radiogroup" aria-label={label}>
      <Text variant="label">{label}</Text>
      <View className="flex-row flex-wrap gap-2">
        {options.map((o) => {
          const on = o.value === value;
          return (
            <Pressable
              key={o.value}
              role="radio"
              aria-checked={on}
              disabled={off}
              onPress={() => onPick(o.value)}
              className={cn("min-h-11 justify-center rounded-control border px-4", on ? "border-primary bg-primary" : "border-input bg-card")}
            >
              <Text className={cn("font-semibold", on ? "text-primary-foreground" : "text-foreground")} numberOfLines={1}>
                {o.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
