// DMS8 check-in at the door (contract: apps/mobile/tests/dms8-contract.md, part A): the web's
// CheckIn (apps/events/components/checkin.tsx, PR 264) on the phone, opened in place of the lives
// Sign-ups tab. Tap a confirmed name when they arrive and they join the player list (the domain's
// checkIn, the same add as "Add to event"); tap again before the start to take them off. A row
// shows the name, rating and lives only, for a busy door. Every change goes through the open
// event's apply, so it saves offline and Undo takes it back; Paid / Not paid is not undoable, as
// the web. The rules and words are lib/director/check-in.ts's.
// QA minor 1: Paid / Not paid wear the kit's success and neutral tones (paidTone) at one fixed
// width, so "Not paid" doesn't read as an error and "Here" stays put when it flips. Minor 3: the
// count takes the focus when check-in opens, as the web's checkin.tsx does.
import type { Tournament } from "@runout/domain/engine";
import type { Registration } from "@runout/domain/signup";
import { useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { CHECK_IN, checkInStep, checkInView, createTapGuard, paidStep, paidTone, type CheckInRowView } from "@/lib/director/check-in";
import type { DirectorEvent } from "@/lib/director/use-director-event";
import { useFocusNext } from "@/lib/use-focus-next";
import { cn } from "@/lib/utils";

/** The kit tones of the Paid / Not paid button: success edge and text once paid, the neutral field edge before. */
const PAID_TONE = {
  ok: { box: "border-status-ok", text: "text-status-ok" },
  neutral: { box: "border-input", text: "text-muted-foreground" },
} as const;

type Apply = DirectorEvent<Tournament>["apply"];

function Row({ row, onTap, onPaid }: { row: CheckInRowView; onTap: (row: CheckInRowView) => void; onPaid: (row: CheckInRowView) => void }) {
  return (
    <View className={cn("flex-row items-center gap-2 border-b border-border py-1", row.here && "bg-raised")}>
      <Pressable
        role="button"
        accessibilityRole="button"
        aria-label={`${row.name}, ${row.line}: ${row.state}`}
        accessibilityState={{ selected: row.pressed === true, disabled: row.disabled }}
        aria-selected={row.pressed ?? undefined}
        disabled={row.disabled}
        onPress={() => onTap(row)}
        className={cn("min-h-14 flex-1 flex-row items-center gap-3 rounded-control px-2 py-2", !row.disabled && "active:bg-accent")}
      >
        <View className={cn("h-3 w-3 rounded-full border", row.here ? "border-status-ok bg-status-ok" : "border-border")} />
        <View className="flex-1 gap-0.5">
          <Text className="font-semibold" numberOfLines={1}>
            {row.name}
          </Text>
          <Text variant="caption">{row.line}</Text>
        </View>
        <Text className={cn("text-small font-semibold", row.here ? "text-status-ok" : "text-muted-foreground")}>{row.state}</Text>
      </Pressable>
      {row.paid ? (
        <Button
          size="sm"
          variant="outline"
          className={cn("w-28", PAID_TONE[paidTone(row.paid.paid)].box)}
          accessibilityState={{ selected: row.paid.paid }}
          aria-label={`${row.name}: ${row.paid.label}`}
          onPress={() => onPaid(row)}
        >
          <Text className={PAID_TONE[paidTone(row.paid.paid)].text}>{row.paid.label}</Text>
        </Button>
      ) : null}
    </View>
  );
}

export function CheckIn({
  t,
  registrations,
  apply,
  onBack,
  onWalkIn,
}: {
  t: Tournament;
  registrations: Registration[];
  apply: Apply;
  onBack: () => void;
  /** Opens the Players tab, to add a walk-in or a late player. */
  onWalkIn: () => void;
}) {
  const [query, setQuery] = useState("");
  const [showWaiting, setShowWaiting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // When each row was last tapped, so a double tap counts once instead of checking in and straight out.
  const guard = useMemo(() => createTapGuard(), []);
  const view = checkInView(t, registrations, query, showWaiting);
  // Opening check-in swaps out the button that opened it: the count takes the focus, as on the web.
  const { target } = useFocusNext<"count">("count");

  const tap = async (row: CheckInRowView) => {
    if (!guard.allow(row.registrationId, Date.now())) return;
    const step = checkInStep(row, registrations);
    if (!step) return;
    const result = await apply(step);
    setProblem(result.ok ? null : result.message);
  };
  const paid = async (row: CheckInRowView) => {
    if (!row.paid) return;
    const result = await apply(paidStep(row.paid.playerId, row.paid.paid), { undoable: false });
    setProblem(result.ok ? null : result.message);
  };

  return (
    <View className="gap-4">
      <Card>
        <CardHeader>
          <Text variant="label" className="text-muted-foreground">
            {CHECK_IN.title}
          </Text>
          {/* tabIndex -1: focusable by the code above only, never a tab stop. The heading role sits on the
              accessible wrapper, since VoiceOver reads only the wrapper and would drop the inner Text's. */}
          <View ref={target("count")} tabIndex={-1} accessible role="heading" aria-level={1}>
            <Text variant="display" role={undefined} aria-level={undefined} aria-live="polite" accessibilityLiveRegion="polite">
              {view.count}
            </Text>
          </View>
          <Text variant="muted">{view.help}</Text>
        </CardHeader>
        <CardContent className="flex-row gap-2">
          <Button variant="outline" className="flex-1" onPress={onWalkIn}>
            <Text>{view.walkInLabel}</Text>
          </Button>
          <Button variant="outline" className="flex-1" onPress={onBack}>
            <Text>{CHECK_IN.back}</Text>
          </Button>
        </CardContent>
      </Card>

      {problem ? (
        <Text role="alert" className="text-small font-semibold text-destructive">
          {problem}
        </Text>
      ) : null}

      <Input
        value={query}
        onChangeText={setQuery}
        placeholder="Search by name"
        aria-label={CHECK_IN.search}
        accessibilityLabel={CHECK_IN.search}
        autoComplete="off"
        autoCorrect={false}
        autoCapitalize="none"
        spellCheck={false}
        returnKeyType="search"
      />

      {view.empty ? (
        <Text variant="muted">{view.empty}</Text>
      ) : (
        <View>
          {view.confirmed.map((row) => (
            <Row key={row.registrationId} row={row} onTap={(r) => void tap(r)} onPaid={(r) => void paid(r)} />
          ))}
        </View>
      )}

      {view.waitingToggle ? (
        <View className="gap-2">
          <Button variant="outline" className="self-start" accessibilityState={{ expanded: showWaiting }} onPress={() => setShowWaiting((s) => !s)}>
            <Text>{view.waitingToggle}</Text>
          </Button>
          {view.waiting ? (
            <View className="gap-2">
              <Text variant="muted">{CHECK_IN.waitingNote}</Text>
              {view.waitingEmpty ? (
                <Text variant="muted">{view.waitingEmpty}</Text>
              ) : (
                <View>
                  {view.waiting.map((row) => (
                    <Row key={row.registrationId} row={row} onTap={(r) => void tap(r)} onPaid={(r) => void paid(r)} />
                  ))}
                </View>
              )}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
