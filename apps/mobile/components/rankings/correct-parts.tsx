// "Correct a result" on the hall's desk (apps/mobile/app/rankings/desk.tsx): find a player's
// rated matches from their rankings link, then correct or void one, with a reason and a
// confirm step, as the web desk does. Kit parts and kit colours only; the words and every
// check come from ./corrections.ts, the calls from ./calls.ts.
import { useRef, useState } from "react";
import { View } from "react-native";
import type { ProfileHistoryPoint } from "@runout/api/rankings";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { loadProfile, sendCorrection } from "./calls";
import { CORRECT_WORDS, correctedWords, correctionBody, correctionChoices, correctionConfirm, matchWords, MAX_REASON, playerIdFrom, refusalWords, type CorrectionKind } from "./corrections";
import { dateText, gameLabel } from "./model";
import { Chip } from "./parts";

type Found = { player: { id: string; name: string }; history: ProfileHistoryPoint[] };

export function CorrectCard() {
  const [link, setLink] = useState("");
  const [found, setFound] = useState<Found | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const find = async (id: string | null = playerIdFrom(link)) => {
    if (!id) {
      setFound(null);
      return setProblem(CORRECT_WORDS.badLink);
    }
    setBusy(true);
    setProblem(null);
    const r = await loadProfile(api, id);
    setBusy(false);
    if (!r.ok) {
      setFound(null);
      return setProblem(r.code === "not-found" ? CORRECT_WORDS.notFound : r.message);
    }
    setFound({ player: { id: r.data.player.id, name: r.data.player.name }, history: r.data.history });
  };

  return (
    <Card aria-label={CORRECT_WORDS.title}>
      <CardHeader className="gap-1">
        <CardTitle>{CORRECT_WORDS.title}</CardTitle>
        <CardDescription>{CORRECT_WORDS.intro}</CardDescription>
      </CardHeader>
      <CardContent className="gap-3">
        <View className="flex-row items-center gap-2">
          <Input
            className="w-auto flex-1"
            accessibilityLabel="Player's rankings link"
            placeholder="Player's rankings link"
            autoCapitalize="none"
            autoCorrect={false}
            value={link}
            onChangeText={setLink}
            onSubmitEditing={() => find()}
            aria-invalid={!!problem}
          />
          <Button onPress={() => find()} disabled={busy}>
            <Text>{busy ? "Looking" : "Find matches"}</Text>
          </Button>
        </View>
        {problem && (
          <Text variant="small" className="text-destructive" role="alert">
            {problem}
          </Text>
        )}
        {done && (
          <Text variant="small" role="status" aria-live="polite" className="text-status-ok">
            {done}
          </Text>
        )}
        {found &&
          (found.history.length === 0 ? (
            <Text variant="muted">{CORRECT_WORDS.noMatches}</Text>
          ) : (
            <View className="gap-0 rounded-control border border-border" role="list" aria-label={`${found.player.name}'s rated matches, newest first`}>
              {found.history.map((h, i) => (
                <CorrectRow
                  key={h.matchId}
                  h={h}
                  player={found.player}
                  last={i === found.history.length - 1}
                  onDone={(words) => {
                    setDone(words);
                    // Read the matches again, so the row shows the result as it now stands.
                    void find(found.player.id);
                  }}
                />
              ))}
            </View>
          ))}
      </CardContent>
    </Card>
  );
}

type Step = { kind: "closed" } | { kind: "edit" } | { kind: "confirm" };

/** One of the player's matches: closed, picking the correction, or the confirm step before it is sent. */
export function CorrectRow({ h, player, last, onDone }: { h: ProfileHistoryPoint; player: { id: string; name: string }; last: boolean; onDone: (words: string) => void }) {
  const [step, setStep] = useState<Step>({ kind: "closed" });
  const [pick, setPick] = useState<CorrectionKind | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<{ field: string | null; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // Set before the first await, so a second tap in the same moment (before the button shows
  // as busy) sends nothing more. The server also refuses the same correction twice.
  const flight = useRef(false);
  const reasonId = `correct-reason-${h.matchId}`;

  const ask = () => {
    const out = correctionBody(pick, reason, h, player);
    if (!out.ok) return setError({ field: out.field, message: out.problem });
    setError(null);
    setStep({ kind: "confirm" });
  };
  const send = async () => {
    if (flight.current) return;
    flight.current = true;
    setBusy(true);
    const r = await sendCorrection(api, h, player, pick, reason);
    flight.current = false;
    setBusy(false);
    if (r.ok) {
      setStep({ kind: "closed" });
      setPick(null);
      setReason("");
      return onDone(correctedWords(pick!));
    }
    setStep({ kind: "edit" });
    setError({ field: r.field ?? null, message: refusalWords(r) });
  };
  const confirm = step.kind === "confirm" && pick ? correctionConfirm(pick, h, player) : null;

  return (
    <View role="listitem" className={cn("gap-2 px-3 py-3", !last && "border-b border-border")}>
      <Text className="font-semibold">{matchWords(h, player)}</Text>
      <Text variant="caption">
        {dateText(h.at)} · {gameLabel(h.gameType)}
        {h.corrected ? " · corrected by the venue" : ""}
      </Text>
      {step.kind === "closed" ? (
        <Button size="sm" variant="outline" className="self-start" onPress={() => setStep({ kind: "edit" })}>
          <Text>Correct this result</Text>
        </Button>
      ) : confirm ? (
        <View className="gap-2 rounded-control border border-status-caution px-3 py-3" aria-live="polite">
          <Text variant="h3">{confirm.title}</Text>
          <Text variant="small">{confirm.body}</Text>
          <Text variant="caption">Your reason: &ldquo;{reason.trim()}&rdquo;</Text>
          <View className="flex-row flex-wrap gap-2">
            <Button size="sm" variant={pick === "void" ? "destructive" : "default"} disabled={busy} onPress={send}>
              <Text>{busy ? "Saving" : confirm.action}</Text>
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onPress={() => setStep({ kind: "edit" })}>
              <Text>Back</Text>
            </Button>
          </View>
        </View>
      ) : (
        <View className="gap-3">
          <View className="flex-row flex-wrap gap-2" role="radiogroup" aria-label="How to correct it">
            {correctionChoices(h, player).map((c) => (
              <Chip key={c.value} label={c.label} selected={pick === c.value} onPress={() => setPick(c.value)} />
            ))}
          </View>
          <View className="gap-2">
            <Text variant="label" nativeID={`${reasonId}-label`}>
              Reason, kept on the record
            </Text>
            <Input
              value={reason}
              onChangeText={setReason}
              maxLength={MAX_REASON}
              aria-labelledby={`${reasonId}-label`}
              aria-invalid={error?.field === "reason"}
              placeholder="For example: score sheet was entered the wrong way round"
            />
          </View>
          <View className="flex-row flex-wrap gap-2">
            <Button size="sm" onPress={ask} disabled={busy}>
              <Text>Continue</Text>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onPress={() => {
                setStep({ kind: "closed" });
                setError(null);
              }}
            >
              <Text>Cancel</Text>
            </Button>
          </View>
        </View>
      )}
      {error && (
        <Text variant="small" className="text-destructive" role="alert">
          {error.message}
        </Text>
      )}
    </View>
  );
}
