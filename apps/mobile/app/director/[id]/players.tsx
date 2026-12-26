// DMS4 Players tab: add a player (lives from the rating chart, or typed when unrated), a late
// player while running, one life more or less, remove before the start. The form checks and
// the engine calls are in components/director/players/player-form.ts; the copy changes only
// through the open event's apply. Paid toggles on rows are the Payouts tab's (DMS5).
// Contract: apps/mobile/tests/dms4-contract.md.
// DMS8 QA minor 3: opened from check-in's "Add a walk-in" (?add=walk-in), Name takes the focus, as
// the web's Players tab does after its focusAdd.
import type { Tournament } from "@runout/domain/engine";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useOpenDirectorEvent } from "@/components/director/event-context";
import {
  addPlayerStep,
  addTitle,
  canAddPlayers,
  canRemove,
  cleanLives,
  cleanRating,
  lateNote,
  livesHint,
  livesStep,
  playerRows,
  removedNote,
  removeQuestion,
  removeStep,
  sameNameView,
  startLabel,
  startPath,
} from "@/components/director/players/player-form";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { ClaimCode } from "@/components/director/players/claim-code";
import { claimableIds } from "@/lib/claim";
import { opensForWalkIn } from "@/lib/director/check-in";
import { cn } from "@/lib/utils";

export default function PlayersTab() {
  const event = useOpenDirectorEvent<Tournament>();
  const { id = "", add: opener } = useLocalSearchParams<{ id: string; add?: string }>();
  const [name, setName] = useState("");
  // A note tells two players with the same name apart on the board (the web's #166 rule).
  const [nameNote, setNameNote] = useState("");
  const [rating, setRating] = useState("");
  // The choice sticks between players, as on the web: a league night is mostly one or the other.
  const [unrated, setUnrated] = useState(false);
  const [lives, setLives] = useState("3");
  const [paid, markPaidAtDoor] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Remove asks first in its own row (QA F3); the note after says who went.
  const [removing, setRemoving] = useState<string | null>(null);
  const [removed, setRemoved] = useState<{ id: string; name: string } | null>(null);

  const t = event.saved?.t;
  if (!t) return null;
  const rows = playerRows(t);
  // Typed-in walk-ins can be handed to their player's account with a one-time code (decision 0046),
  // once the event is on the server; sign-ups link from their own phone.
  const directorKey = event.saved?.key ?? null;
  const claimable = claimableIds(t.players, (event.saved?.rev ?? 0) > 0 && !!directorKey);
  const editable = canAddPlayers(t);
  const removable = canRemove(t);
  const note = lateNote(t);
  const same = sameNameView(t, name, nameNote);
  // The note goes once the player is back (Undo) or anything else changes.
  const removedLine = removed && !t.players.some((x) => x.id === removed.id) ? removedNote(removed.name) : null;

  const run = async (step: (x: Tournament) => Tournament) => {
    setBusy(true);
    setRemoved(null);
    const result = await event.apply(step);
    setBusy(false);
    setProblem(result.ok ? null : result.message);
    return result.ok;
  };

  const add = async () => {
    // The warning under the name already says what to do, as on the web.
    if (same.clash) return setProblem(null);
    const check = addPlayerStep({ name, rating, unrated, lives, paid, note: same.needsNote ? nameNote : "" });
    if (!check.ok) return setProblem(check.message);
    if (!(await run(check.step))) return;
    setName("");
    setNameNote("");
    setRating("");
    setLives("3");
  };

  const remove = async (p: { id: string; name: string }) => {
    setRemoving(null);
    if (await run(removeStep(p.id))) setRemoved({ id: p.id, name: p.name });
  };

  // A reason under the form is about what was typed, so it goes as soon as the typing changes (QA F4).
  function edit<V>(setter: (v: V) => void) {
    return (v: V) => {
      setProblem(null);
      setter(v);
    };
  }

  const livesNum = Number(lives);

  return (
    <Screen className="pt-4">
      {t.status === "setup" && t.cancelled == null ? (
        <View className="gap-2">
          <Button className="self-start" disabled={t.players.length < 2} onPress={() => router.replace(startPath(id))}>
            <Text>{startLabel(t)}</Text>
          </Button>
          <Text variant="caption">Start opens the Round tab and asks once more before the draw is made.</Text>
        </View>
      ) : null}

      {editable ? (
        <Card>
          <CardHeader>
            <CardTitle>{addTitle(t)}</CardTitle>
            {note ? <Text variant="muted">{note}</Text> : null}
          </CardHeader>
          <CardContent className="gap-4">
            <View className="gap-1.5">
              <Text variant="label" nativeID="player-name">
                Name
              </Text>
              <Input
                autoFocus={opensForWalkIn(opener)}
                value={name}
                onChangeText={edit(setName)}
                autoCapitalize="words"
                autoComplete="off"
                autoCorrect={false}
                returnKeyType="done"
                aria-labelledby="player-name"
                aria-invalid={same.clash ? true : undefined}
                aria-describedby={same.message ? "player-name-same" : undefined}
              />
              {same.message ? (
                <Text
                  nativeID="player-name-same"
                  variant={same.clash ? undefined : "muted"}
                  className={same.clash ? "font-semibold text-status-caution" : undefined}
                  aria-live="polite"
                >
                  {same.message}
                </Text>
              ) : null}
            </View>

            {same.needsNote ? (
              <View className="gap-1.5">
                <Text variant="label" nativeID="player-name-note">
                  Note to tell them apart
                </Text>
                <Input
                  value={nameNote}
                  onChangeText={edit(setNameNote)}
                  placeholder="Last initial or nickname"
                  maxLength={30}
                  autoComplete="off"
                  autoCorrect={false}
                  aria-labelledby="player-name-note"
                  aria-describedby="player-name-same"
                />
              </View>
            ) : null}

            {unrated ? (
              <View className="gap-1.5">
                <Text variant="label" nativeID="player-lives">
                  Lives
                </Text>
                <View className="flex-row items-center gap-2">
                  <Button variant="outline" size="icon" aria-label="One less life" onPress={() => edit(setLives)(String(Math.max(1, (livesNum || 1) - 1)))}>
                    <Text>−</Text>
                  </Button>
                  <Input
                    className="w-20 text-center"
                    value={lives}
                    onChangeText={edit((x: string) => setLives(cleanLives(x)))}
                    keyboardType="number-pad"
                    selectTextOnFocus
                    aria-labelledby="player-lives"
                  />
                  <Button variant="outline" size="icon" aria-label="One more life" onPress={() => edit(setLives)(cleanLives(String((livesNum || 0) + 1)))}>
                    <Text>+</Text>
                  </Button>
                </View>
                <Button variant="link" size="sm" className="self-start px-0" onPress={() => edit(setUnrated)(false)}>
                  <Text>Have a Fargo rating?</Text>
                </Button>
              </View>
            ) : (
              <View className="gap-1.5">
                <Text variant="label" nativeID="player-rating">
                  Fargo rating
                </Text>
                <Input value={rating} onChangeText={edit((x: string) => setRating(cleanRating(x)))} keyboardType="number-pad" aria-labelledby="player-rating" />
                <Text variant="muted">{livesHint(rating)}</Text>
                <Button variant="link" size="sm" className="self-start px-0" onPress={() => edit(setUnrated)(true)}>
                  <Text>Don&apos;t have a Fargo rating?</Text>
                </Button>
              </View>
            )}

            <Pressable
              role="checkbox"
              aria-checked={paid}
              aria-label={`Paid $${t.entryFee}`}
              onPress={() => markPaidAtDoor((x) => !x)}
              className="min-h-11 flex-row items-center gap-3 self-start"
            >
              <View className={cn("size-6 items-center justify-center rounded-control border", paid ? "border-primary bg-primary" : "border-input bg-card")}>
                {/* The tick is drawn only: the box's name is "Paid $N" and its state is aria-checked (QA F7). */}
                {paid ? (
                  <Text className="text-small font-bold text-primary-foreground" aria-hidden importantForAccessibility="no">
                    ✓
                  </Text>
                ) : null}
              </View>
              <Text>Paid ${t.entryFee}</Text>
            </Pressable>

            {problem ? (
              <Text className="text-destructive" role="alert" aria-live="assertive">
                {problem}
              </Text>
            ) : null}

            <Button onPress={add} disabled={busy}>
              <Text>Add player</Text>
            </Button>
          </CardContent>
        </Card>
      ) : problem ? (
        <Text className="text-destructive" role="alert" aria-live="assertive">
          {problem}
        </Text>
      ) : null}

      {removedLine ? (
        <Text role="status" aria-live="polite" variant="muted">
          {removedLine}
        </Text>
      ) : null}

      {rows.length === 0 ? (
        <Text variant="muted">No players yet.</Text>
      ) : (
        <View className="gap-2">
          <Text variant="h3">
            {rows.length} {rows.length === 1 ? "player" : "players"}
          </Text>
          {rows.map((p) => (
            <View key={p.id} className={cn("gap-2 rounded-box border border-border bg-card p-3", p.out && "opacity-60")}>
              <View className="flex-row items-center justify-between gap-3">
                <Text className="flex-1 font-semibold" numberOfLines={1}>
                  {p.name}
                  {p.rating != null ? <Text variant="muted"> · {p.rating}</Text> : null}
                </Text>
                <Text variant="muted">{p.out ? "Out" : `${p.lives} ${p.lives === 1 ? "life" : "lives"}`}</Text>
              </View>
              {editable && removable && removing === p.id ? (
                <View className="gap-2" role="alert">
                  <Text className="font-semibold">{removeQuestion(p.name)}</Text>
                  <View className="flex-row flex-wrap gap-2">
                    <Button variant="outline" size="sm" disabled={busy} onPress={() => setRemoving(null)} aria-label={`Keep ${p.name}`}>
                      <Text>Keep</Text>
                    </Button>
                    <Button variant="destructive" size="sm" disabled={busy} onPress={() => remove(p)} aria-label={`Yes, remove ${p.name}`}>
                      <Text>Yes, remove</Text>
                    </Button>
                  </View>
                </View>
              ) : editable ? (
                <View className="flex-row flex-wrap gap-2">
                  <Button variant="outline" size="sm" disabled={busy} onPress={() => run(livesStep(p.id, -1))} aria-label={`Remove a life from ${p.name}`}>
                    <Text>− life</Text>
                  </Button>
                  <Button variant="outline" size="sm" disabled={busy} onPress={() => run(livesStep(p.id, 1))} aria-label={`Add a life to ${p.name}`}>
                    <Text>+ life</Text>
                  </Button>
                  {removable ? (
                    <Button variant="destructive" size="sm" disabled={busy} onPress={() => setRemoving(p.id)} aria-label={`Remove ${p.name}`}>
                      <Text>Remove</Text>
                    </Button>
                  ) : null}
                </View>
              ) : null}
              {claimable.has(p.id) && directorKey && removing !== p.id ? <ClaimCode eventId={t.id} entryId={p.id} name={p.name} directorKey={directorKey} /> : null}
            </View>
          ))}
        </View>
      )}
    </Screen>
  );
}
