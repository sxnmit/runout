// DMS5 Finish by hand: name the winner (and the runner-up when 2nd pays), add a note for
// players, see the places and money before the confirm, then Finish it. The picks, the engine's
// refusal and the step are in components/director/finish/finish-view.ts (finishRefusal and
// finishWith, the web's finish card words); the copy changes only through the open event's apply.
// Undo in the shell takes a finish back, as on the web. Once finished, the screen offers "Rate
// these matches" (components/director/finish/rate-card.tsx); nothing rates by itself.
// Contract: apps/mobile/tests/dms5-contract.md.
import type { Tournament } from "@runout/domain/engine";
import { REASON_MAX } from "@runout/domain/lifecycle";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useOpenDirectorEvent } from "@/components/director/event-context";
import {
  FINISH_INTRO,
  NOTE_LABEL,
  NOTE_PLACEHOLDER,
  UNDO_NOTE,
  finishHeading,
  finishPick,
  finishPreview,
  finishStep,
  runnerUpLabel,
  winnerLabel,
} from "@/components/director/finish/finish-view";
import { RateMatches } from "@/components/director/finish/rate-card";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

export default function FinishScreen() {
  const event = useOpenDirectorEvent<Tournament>();
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  const [winner, setWinner] = useState<string | null>(null);
  const [runnerUp, setRunnerUp] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);

  const t = event.saved?.t;
  if (!t) return null;
  const payoutsPath = `/director/${encodeURIComponent(id)}/payouts`;
  const back = () => router.replace(payoutsPath);
  const preview = finishPreview(t);

  if (!preview) {
    return (
      <Screen className="pt-4">
        <Text variant="h2">{t.status === "done" ? "This event is finished" : "Nothing to finish yet"}</Text>
        <Text variant="muted">
          {t.status === "done" ? "The result is on the Payouts tab." : "Only a running event that isn't cancelled can be finished by hand."}
        </Text>
        {t.status === "done" && event.saved ? <RateMatches t={t} directorKey={event.saved.key} /> : null}
        <Button variant="outline" className="self-start" onPress={back}>
          <Text>Back to Payouts</Text>
        </Button>
      </Screen>
    );
  }

  const pick = finishPick(preview, winner, runnerUp);
  const problem = refused ?? pick.problem;

  const finish = async () => {
    if (!pick.canFinish || !pick.winner || busy) return;
    setBusy(true);
    const done = await event.apply(finishStep(pick.winner, pick.runnerUp, note));
    setBusy(false);
    if (!done.ok) return setRefused(`${done.message}.`);
    // Stays here: the finished screen offers "Rate these matches" next, and Back to Payouts.
  };

  const choose = (set: (id: string | null) => void) => (playerId: string | null) => {
    setRefused(null);
    set(playerId);
  };

  return (
    <Screen className="pt-4">
      <Card aria-label="Finish the tournament">
        <CardHeader>
          <CardTitle>{finishHeading(t.name)}</CardTitle>
          <Text variant="muted">{pick.onlyLine ?? FINISH_INTRO}</Text>
        </CardHeader>
        <CardContent className="gap-5">
          {pick.onlyLine ? null : (
            <>
              <Picker label={winnerLabel(preview.first)} players={preview.players} value={winner} onPick={choose(setWinner)} />
              {pick.asksRunnerUp ? <Picker label={runnerUpLabel(preview.second)} players={preview.players} value={runnerUp} onPick={choose(setRunnerUp)} /> : null}
            </>
          )}

          <View className="gap-1.5">
            <Text variant="label" nativeID="finish-note">
              {NOTE_LABEL}
            </Text>
            <Input
              value={note}
              onChangeText={(text) => {
                setRefused(null);
                setNote(text);
              }}
              maxLength={REASON_MAX}
              placeholder={NOTE_PLACEHOLDER}
              autoComplete="off"
              aria-labelledby="finish-note"
            />
          </View>

          {problem ? (
            <Text role="alert" className="text-small font-semibold text-status-caution">
              {problem}
            </Text>
          ) : null}

          <View className="flex-row flex-wrap gap-2">
            <Button disabled={!pick.canFinish || busy} onPress={() => void finish()}>
              <Text>Finish it</Text>
            </Button>
            <Button variant="outline" onPress={back}>
              <Text>Keep playing</Text>
            </Button>
          </View>
          <Text variant="caption">{UNDO_NOTE}</Text>
        </CardContent>
      </Card>
    </Screen>
  );
}

/** One place's pick: every player still in, by name, one tap each (the web's select). */
function Picker({ label, players, value, onPick }: { label: string; players: { id: string; name: string }[]; value: string | null; onPick: (id: string | null) => void }) {
  return (
    <View className="gap-2" role="radiogroup" aria-label={label}>
      <Text variant="label">{label}</Text>
      <View className="flex-row flex-wrap gap-2">
        {players.map((p) => {
          const on = p.id === value;
          return (
            <Pressable
              key={p.id}
              role="radio"
              aria-checked={on}
              onPress={() => onPick(on ? null : p.id)}
              className={cn("min-h-11 justify-center rounded-control border px-4", on ? "border-primary bg-primary" : "border-input bg-card")}
            >
              <Text className={cn("font-semibold", on ? "text-primary-foreground" : "text-foreground")} numberOfLines={1}>
                {p.name}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
