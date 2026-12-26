// The director's hall card on the phone's Sign-ups tab (docs/decisions/0050-event-at-a-hall.md),
// as the web's (apps/events/components/event-hall-card.tsx): where the event is, a request
// waiting for a hall, or what a hall said; pick a hall from the hall finder (by city), take a
// waiting request back, take the event off its hall (asks first). The words and steps are
// @runout/domain/director/event-hall's; the calls are lib/director/event-hall.ts's. Nobody is
// emailed or texted.
import {
  NOBODY_TOLD,
  SIGN_IN_TO_ASK,
  askHall,
  choiceNote,
  hallDay,
  hallSummary,
  pickLabel,
  unlinkHall,
  withdrawHall,
  type HallChoice,
  type HallView,
  type StepResult,
} from "@runout/domain/director/event-hall";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { api } from "@/lib/api";
import { SIGN_IN_ROUTE, findHalls, myHallsRun, phoneHallCalls } from "@/lib/director/event-hall";
import { useSession } from "@/lib/use-session";

export function EventHallCard({ id, directorKey }: { id: string; directorKey: string }) {
  const session = useSession();
  const [view, setView] = useState<HallView | null>(null);
  const [readFailed, setReadFailed] = useState<string | null>(null);
  const [said, setSaid] = useState<{ text: string; failed: boolean } | null>(null);
  const [mode, setMode] = useState<"card" | "pick" | "off">("card");
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);

  const read = async () => {
    const r = await phoneHallCalls(api, id, directorKey).state();
    if (r.ok) {
      setView(r.data);
      setReadFailed(null);
    } else setReadFailed(r.message);
  };
  useEffect(() => {
    // Read once per event and key, after the first draw.
    const t = setTimeout(() => void read(), 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, directorKey]);

  const step = async (run: () => Promise<StepResult>) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    try {
      const r = await run();
      setSaid({ text: r.said, failed: r.failed });
      if (r.view) setView(r.view);
      if (!r.failed) setMode("card");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  const calls = () => phoneHallCalls(api, id, directorKey);

  if (!view) {
    return (
      <Card>
        <CardHeader>
          <Text variant="caption" className="font-semibold uppercase text-primary">
            Hall
          </Text>
          <CardTitle>{readFailed ? "Couldn't check the hall" : "Checking the hall"}</CardTitle>
          {readFailed ? <CardDescription>{readFailed}</CardDescription> : null}
        </CardHeader>
        {readFailed ? (
          <CardContent>
            <Button variant="outline" onPress={() => void read()}>
              <Text>Try again</Text>
            </Button>
          </CardContent>
        ) : null}
      </Card>
    );
  }

  const summary = hallSummary(view, hallDay);
  const waitingAt = view.request?.status === "waiting" ? view.request.venueName : null;
  const at = view.venue;
  return (
    <Card className={summary.kind === "at" ? "border-primary" : undefined}>
      <CardHeader>
        <Text variant="caption" className="font-semibold uppercase text-primary">
          Hall
        </Text>
        <CardTitle>{summary.title}</CardTitle>
        <CardDescription>{summary.detail}</CardDescription>
      </CardHeader>
      <CardContent className="gap-3">
        {said ? (
          <Text role={said.failed ? "alert" : "status"} aria-live="polite" className={said.failed ? "text-small font-semibold text-destructive" : "text-small font-semibold text-primary"}>
            {said.text}
          </Text>
        ) : null}
        {mode === "card" ? (
          <View className="gap-2">
            {waitingAt ? (
              <Button variant="outline" disabled={busy} onPress={() => void step(() => withdrawHall(calls(), waitingAt))}>
                <Text>Take the request back</Text>
              </Button>
            ) : null}
            <Button variant={summary.kind === "none" || summary.kind === "refused" ? "default" : "outline"} disabled={busy} onPress={() => setMode("pick")}>
              <Text>{summary.kind === "at" ? "Move to another hall" : summary.kind === "waiting" ? "Ask another hall" : "Pick a hall"}</Text>
            </Button>
            {at ? (
              <Button variant="outline" disabled={busy} onPress={() => setMode("off")}>
                <Text>{`Take it off ${at.venueName}`}</Text>
              </Button>
            ) : null}
          </View>
        ) : null}
        {mode === "off" && at ? (
          <View className="gap-2">
            <Text>{`Take it off ${at.venueName}? Its members then pay the full entry, and it leaves the hall's events list.`}</Text>
            <Button variant="destructive" disabled={busy} onPress={() => void step(() => unlinkHall(calls(), at.venueName))}>
              <Text>Take it off</Text>
            </Button>
            <Button variant="outline" onPress={() => setMode("card")}>
              <Text>Keep it there</Text>
            </Button>
          </View>
        ) : null}
        {mode === "pick" ? (
          session.status === "off" ? (
            <View className="gap-2">
              <Text variant="muted">This version of the app can&apos;t sign in, so an event can&apos;t be put at a hall here.</Text>
              <Button variant="outline" onPress={() => setMode("card")}>
                <Text>Close</Text>
              </Button>
            </View>
          ) : session.status !== "in" ? (
            <View className="gap-2">
              <Text>{SIGN_IN_TO_ASK}</Text>
              <Button onPress={() => router.push(SIGN_IN_ROUTE)}>
                <Text>Sign in</Text>
              </Button>
              <Button variant="outline" onPress={() => setMode("card")}>
                <Text>Not now</Text>
              </Button>
            </View>
          ) : (
            <HallPicker busy={busy} onPick={(c) => void step(() => askHall(calls(), c))} onClose={() => setMode("card")} />
          )
        ) : null}
      </CardContent>
    </Card>
  );
}

function HallPicker({ busy, onPick, onClose }: { busy: boolean; onPick: (c: HallChoice) => void; onClose: () => void }) {
  const [city, setCity] = useState("");
  const [found, setFound] = useState<HallChoice[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  // The halls this account owns or manages: asking one puts the event there at once.
  const [runs, setRuns] = useState<ReadonlySet<string>>(new Set());

  const search = async () => {
    if (!city.trim()) return setProblem("Type the hall's city.");
    setSearching(true);
    setProblem(null);
    const r = await findHalls(api, city);
    setSearching(false);
    if (!r.ok) {
      setFound(null);
      return setProblem(r.message);
    }
    setFound(r.data);
    // When it can't be read, every hall says Ask; the server still puts it straight there.
    if (r.data.some((c) => c.venueAccountId)) setRuns(await myHallsRun(api));
  };

  return (
    <View className="gap-3">
      <View className="gap-1.5">
        <Text variant="label">Hall&apos;s city</Text>
        <Input value={city} onChangeText={setCity} aria-label="Hall's city" autoCorrect={false} returnKeyType="search" onSubmitEditing={() => void search()} />
      </View>
      <Button disabled={searching} onPress={() => void search()}>
        <Text>{searching ? "Searching" : "Find halls"}</Text>
      </Button>
      {problem ? (
        <Text role="alert" className="text-small font-semibold text-destructive">
          {problem}
        </Text>
      ) : null}
      {found && found.length === 0 ? <Text variant="muted">No halls in the finder for that city yet.</Text> : null}
      {found?.map((h) => {
        const note = choiceNote(h);
        return (
          <View key={h.id} className="gap-1 rounded-box border border-border px-3 py-3">
            <Text className="font-semibold">{h.name}</Text>
            <Text variant="muted">{[h.addressLine, h.city].filter(Boolean).join(", ")}</Text>
            {note ? (
              <Text variant="muted">{note}</Text>
            ) : (
              <Button variant="outline" disabled={busy} aria-label={pickLabel(h, runs) === "Put it here" ? `Put it at ${h.name}` : undefined} onPress={() => onPick(h)}>
                <Text>{pickLabel(h, runs)}</Text>
              </Button>
            )}
          </View>
        );
      })}
      <Text variant="muted">{NOBODY_TOLD}</Text>
      <Button variant="ghost" onPress={onClose}>
        <Text>Cancel</Text>
      </Button>
    </View>
  );
}
