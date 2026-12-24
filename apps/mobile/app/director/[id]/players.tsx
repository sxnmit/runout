// DMS4 Players tab: add a player (lives from the rating chart, or typed when unrated), a late
// player while running, one life more or less, remove before the start. The form checks and
// the engine calls are in components/director/players/player-form.ts; the copy changes only
// through the open event's apply. Paid toggles on rows are the Payouts tab's (DMS5).
// Contract: apps/mobile/tests/dms4-contract.md.
import type { Tournament } from "@runout/domain/engine";
import { router, useLocalSearchParams } from "expo-router";
import { Minus, Plus, Trash2 } from "lucide-react-native";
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
import { Block, EmptyState, ListCard, TABULAR } from "@/components/pool/bits";
import { BallLives } from "@/components/scoreboard";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

export default function PlayersTab() {
  const event = useOpenDirectorEvent<Tournament>();
  const { id = "" } = useLocalSearchParams<{ id: string }>();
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
  // The add form folds to one "Add a player" row once someone is on the list, so the list sits
  // above the fold. null: not chosen yet (open only while the list is empty).
  const [formOpen, setFormOpen] = useState<boolean | null>(null);

  const t = event.saved?.t;
  if (!t) return null;
  const rows = playerRows(t);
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
    setFormOpen(true);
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
  const ready = t.players.length >= 2;
  const startShown = t.status === "setup" && t.cancelled == null;
  // One yellow per screen: Start once it can be pressed, else Add player is the next step.
  const addMain = !(startShown && ready);
  const showForm = formOpen ?? rows.length === 0;
  // The stepper's middle is as wide as the most balls on the list, so every minus lines up.
  const livesWidth = livesColumn(rows);

  return (
    <Screen className="pt-4">
      {startShown ? (
        <View className="gap-2">
          {/* The screen's one yellow once two players are in; raised and quiet before that. */}
          <Button
            size="lg"
            variant={ready ? "default" : "secondary"}
            disabled={!ready}
            className={cn(!ready && "opacity-100")}
            onPress={() => router.replace(startPath(id))}
          >
            <Text className={cn(!ready && "text-muted-foreground")}>{startLabel(t)}</Text>
          </Button>
          <Text variant="caption">Start opens the Round tab and asks once more before the draw is made.</Text>
        </View>
      ) : null}

      {editable && !showForm ? (
        <ListCard>
          <Pressable
            role="button"
            aria-label={addTitle(t)}
            aria-expanded={false}
            onPress={() => setFormOpen(true)}
            className="min-h-14 flex-row items-center gap-3 px-4 py-3 active:bg-raised"
          >
            <View className="h-9 w-9 items-center justify-center rounded-full bg-raised">
              <Icon as={Plus} size={18} className="text-foreground" />
            </View>
            <View className="min-w-0 flex-1 gap-0.5">
              <Text className="font-semibold text-body">{addTitle(t)}</Text>
              {note ? <Text variant="muted">{note}</Text> : null}
            </View>
          </Pressable>
        </ListCard>
      ) : null}

      {editable && showForm ? (
        <Card>
          <CardHeader className="flex-row items-start justify-between gap-3">
            <View className="min-w-0 flex-1 gap-1.5">
              <CardTitle>{addTitle(t)}</CardTitle>
              {note ? <Text variant="muted">{note}</Text> : null}
            </View>
            {rows.length > 0 ? (
              <Button variant="ghost" size="sm" className="-mr-3 -mt-2" aria-expanded onPress={() => setFormOpen(false)}>
                <Text className="text-muted-foreground">Done</Text>
              </Button>
            ) : null}
          </CardHeader>
          <CardContent className="gap-4">
            <View className="gap-1.5">
              <Text variant="label" nativeID="player-name">
                Name
              </Text>
              <Input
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

            <Button variant={addMain ? "default" : "secondary"} onPress={add} disabled={busy}>
              <Text>Add player</Text>
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {!(editable && showForm) && problem ? (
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
        <ListCard>
          <EmptyState title="No players yet" message={editable ? "Add the first player above. Two players are enough to start." : null} />
        </ListCard>
      ) : (
        <Block title={`${rows.length} ${rows.length === 1 ? "player" : "players"}`}>
          <ListCard>
            {rows.map((p, i) => (
              <View key={p.id} className={cn(i < rows.length - 1 && "border-b border-border")}>
                <View className="min-h-14 flex-row items-center gap-3 py-2 pl-4 pr-2">
                  <View className="min-w-0 flex-1 gap-0.5">
                    <Text className={cn("text-body", p.out ? "text-muted-foreground" : "font-semibold text-foreground")} numberOfLines={1}>
                      {p.name}
                    </Text>
                    {p.rating != null ? (
                      <Text variant="muted" style={TABULAR}>
                        {p.rating}
                      </Text>
                    ) : null}
                  </View>
                  {editable ? (
                    // Lives as balls between a minus and a plus, in one raised stepper.
                    <View className="flex-row items-center rounded-control bg-raised">
                      <StepButton icon={Minus} label={`Remove a life from ${p.name}`} disabled={busy} onPress={() => run(livesStep(p.id, -1))} />
                      <View className="flex-row items-center justify-end px-1" style={{ width: livesWidth }}>
                        {p.out ? <Text className="flex-1 text-center text-small text-muted-foreground">Out</Text> : <BallLives lives={p.lives} />}
                      </View>
                      <StepButton icon={Plus} label={`Add a life to ${p.name}`} disabled={busy} onPress={() => run(livesStep(p.id, 1))} />
                    </View>
                  ) : p.out ? (
                    <Text variant="muted">Out</Text>
                  ) : (
                    <BallLives lives={p.lives} />
                  )}
                  {editable && removable ? (
                    <Pressable
                      role="button"
                      aria-label={`Remove ${p.name}`}
                      disabled={busy}
                      onPress={() => setRemoving(p.id)}
                      hitSlop={2}
                      className="h-11 w-10 items-center justify-center rounded-control active:bg-raised"
                    >
                      <Icon as={Trash2} size={18} className="text-muted-foreground" />
                    </Pressable>
                  ) : null}
                </View>
                {editable && removable && removing === p.id ? (
                  <View className="gap-2 px-4 pb-3" role="alert">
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
                ) : null}
              </View>
            ))}
          </ListCard>
        </Block>
      )}
    </Screen>
  );
}

/**
 * The stepper's middle width in points: the most balls any row shows (BallLives draws at most six,
 * one for more than six), 16 pt each with a 4 pt gap, the 20 pt count and 4 pt each side.
 */
function livesColumn(rows: { lives: number; out: boolean }[]): number {
  const most = Math.max(1, ...rows.filter((p) => !p.out).map((p) => (p.lives > 6 ? 1 : Math.min(p.lives, 6))));
  return most * 20 + 20 + 8;
}

/** One end of the lives stepper: a 40 pt square in the stepper's raised track, reaching 44 pt with its slop. */
function StepButton({ icon, label, disabled, onPress }: { icon: typeof Minus; label: string; disabled: boolean; onPress: () => void }) {
  return (
    <Pressable
      role="button"
      aria-label={label}
      disabled={disabled}
      onPress={onPress}
      hitSlop={2}
      className={cn("h-10 w-10 items-center justify-center rounded-control active:bg-card", disabled && "opacity-40")}
    >
      <Icon as={icon} size={18} className="text-foreground" />
    </Pressable>
  );
}
