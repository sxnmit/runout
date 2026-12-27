// DMS5 Payouts tab: the pot, 1st and 2nd (or the early split), entries, your cut and what has
// been collected, who has paid, the money settings and the deposit-to-hold note, as the web's
// Payouts tab. Every amount and every check comes from components/director/payouts/payouts-view.ts
// (the domain's own payouts and parseWhole); this screen works out no money. The copy changes
// only through the open event's apply. The app takes no payment and sends none: a paid toggle
// is a note that money was taken at the door.
// Contract: apps/mobile/tests/dms5-contract.md.
import type { Tournament } from "@runout/domain/engine";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useOpenDirectorEvent } from "@/components/director/event-context";
import { finishPreview, resultView, type ResultView } from "@/components/director/finish/finish-view";
import { createDraftCommit } from "@/components/director/payouts/draft-commit";
import {
  PAID_OPTS,
  SETTING_FIELDS,
  depositStep,
  fieldLocked,
  paidRows,
  paidStep,
  payoutsView,
  settingChange,
  startTimeChange,
  startTimeShown,
  type MoneyLine,
  type SettingField,
} from "@/components/director/payouts/payouts-view";
import { START_TIME_HINT, START_TIME_LABEL } from "@runout/domain/start-time";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

type Apply = (step: (t: Tournament) => Tournament, opts?: { undoable?: boolean }) => Promise<boolean>;

export default function PayoutsTab() {
  const event = useOpenDirectorEvent<Tournament>();
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  const [problem, setProblem] = useState<string | null>(null);

  const t = event.saved?.t;
  if (!t) return null;
  const view = payoutsView(t);
  const result = resultView(t);
  const canFinish = finishPreview(t) != null;

  const apply: Apply = async (step, opts) => {
    const done = await event.apply(step, opts);
    setProblem(done.ok ? null : done.message);
    return done.ok;
  };

  return (
    <Screen className="pt-4">
      <Text variant="muted">${view.pot} pot</Text>

      {result ? <ResultCard result={result} /> : null}

      {view.split ? (
        <Card aria-label="Prize split">
          <CardContent className="gap-2 pt-4">
            <Amount label={view.split.heading} amount={view.split.each} big />
            <Text variant="muted">{view.split.line}</Text>
          </CardContent>
        </Card>
      ) : view.places ? (
        <Card aria-label="Prizes">
          <CardContent className="gap-2 pt-4">
            {view.places.map((line) => (
              <Amount key={line.label} label={line.label} amount={line.amount} big />
            ))}
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardContent className="gap-2 pt-4">
          {view.lines.map((line) => (
            <Amount key={line.label} label={line.label} amount={line.amount} />
          ))}
        </CardContent>
      </Card>
      {view.otherFeeNote ? <Text variant="muted">{view.otherFeeNote}</Text> : null}
      {view.owingNote ? <Text className="text-small font-semibold text-status-caution">{view.owingNote}</Text> : null}

      {problem ? (
        <Text role="alert" className="text-small font-semibold text-destructive">
          {problem}
        </Text>
      ) : null}

      <PaidList t={t} apply={apply} />

      <Card>
        <CardHeader>
          <CardTitle>Settings</CardTitle>
        </CardHeader>
        <CardContent className="gap-4">
          {(["entryFee", "houseFee", "firstPct"] as const).map((field) => (
            <SettingInput key={field} t={t} field={field} apply={apply} lockedNote={view.lockedNote} />
          ))}
          {view.lockedNote ? <Text variant="muted">{view.lockedNote}</Text> : null}
          {view.newEntryNote ? <Text variant="muted">{view.newEntryNote}</Text> : null}

          <Pressable
            role="switch"
            aria-checked={view.deposit.on}
            aria-disabled={!view.deposit.canToggle}
            disabled={!view.deposit.canToggle}
            onPress={() => void apply(depositStep())}
            className={cn(
              "min-h-11 flex-row items-center justify-between gap-3 rounded-control border px-3",
              view.deposit.on ? "border-primary bg-primary" : "border-input bg-card",
              !view.deposit.canToggle && "opacity-50",
            )}
          >
            <Text className={cn("flex-1", view.deposit.on && "text-primary-foreground")}>Deposit needed to hold a spot</Text>
            <Text className={cn("font-semibold", view.deposit.on && "text-primary-foreground")}>{view.deposit.on ? "On" : "Off"}</Text>
          </Pressable>
          <Text variant="muted">{view.deposit.note}</Text>

          <SettingInput t={t} field="tables" apply={apply} lockedNote={null} />
          <StartTimeInput t={t} apply={apply} />
        </CardContent>
      </Card>

      {t.status === "done" && !t.cancelled ? (
        <Card>
          <CardHeader>
            <CardTitle>Ratings</CardTitle>
            <CardDescription>Send this event&apos;s matches to the rankings when you&apos;re ready. Nothing is rated until you do.</CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="outline" className="self-start" onPress={() => router.push(`/director/${encodeURIComponent(id)}/finish`)}>
              <Text>Rate these matches</Text>
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {canFinish ? (
        <Card>
          <CardHeader>
            <CardTitle>Finish by hand</CardTitle>
            <CardDescription>Name the winner and runner-up when play ended at the hall without the last results entered.</CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="outline" className="self-start" onPress={() => router.push(`/director/${encodeURIComponent(id)}/finish`)}>
              <Text>Finish the tournament</Text>
            </Button>
          </CardContent>
        </Card>
      ) : null}
    </Screen>
  );
}

function Amount({ label, amount, big }: MoneyLine & { big?: boolean }) {
  return (
    <View className="flex-row items-baseline justify-between gap-3">
      <Text className={cn("flex-1", big ? "text-body" : "text-small text-muted-foreground")}>{label}</Text>
      <Text className={cn("font-semibold", big ? "text-subhead" : "text-body")}>${amount}</Text>
    </View>
  );
}

/** The web's WinnerBanner: the winner and runner-up with the note, or who split the prize. */
function ResultCard({ result }: { result: ResultView }) {
  if (result.kind === "ended") {
    return (
      <Card role="status" aria-label="Result">
        <CardHeader>
          <Text variant="label">Ended early</Text>
          <CardTitle>{result.names.join(", ")}</CardTitle>
          <CardDescription>{result.line}</CardDescription>
          {result.reason ? <Text>{result.reason}</Text> : null}
        </CardHeader>
      </Card>
    );
  }
  return (
    <Card role="status" aria-label="Result">
      <CardHeader>
        <Text variant="label">Winner</Text>
        <CardTitle>{result.winner}</CardTitle>
        {result.runnerUp ? <CardDescription>Runner-up: {result.runnerUp}</CardDescription> : null}
        {result.note ? <Text>{result.note}</Text> : null}
      </CardHeader>
    </Card>
  );
}

/** Who has paid at the door. Director only: players never see it, and it isn't an Undo step. */
function PaidList({ t, apply }: { t: Tournament; apply: Apply }) {
  const rows = paidRows(t);
  if (rows.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Who has paid</CardTitle>
        <CardDescription>A note of entries taken at the door. Only you see it.</CardDescription>
      </CardHeader>
      <CardContent className="gap-2">
        {rows.map((row) => (
          <Pressable
            key={row.id}
            role="switch"
            aria-checked={row.paid}
            aria-label={`${row.name}, ${row.label}`}
            onPress={() => void apply(paidStep(row.id, !row.paid), PAID_OPTS)}
            className="min-h-11 flex-row items-center justify-between gap-3"
          >
            <Text className="flex-1" numberOfLines={1}>
              {row.name}
            </Text>
            <View className={cn("min-h-8 justify-center rounded-control border px-3", row.paid ? "border-primary bg-primary" : "border-input bg-card")}>
              <Text className={cn("text-small font-semibold", row.paid ? "text-primary-foreground" : "text-muted-foreground")}>{row.label}</Text>
            </View>
          </Pressable>
        ))}
      </CardContent>
    </Card>
  );
}

/** One number field, checked as the web's NumberField: on leaving it, a typo shows why and nothing saves. */
function SettingInput({ t, field, apply, lockedNote }: { t: Tournament; field: SettingField; apply: Apply; lockedNote: string | null }) {
  const [draft, setDraft] = useState<string | null>(null);
  // Return and blur both commit; the pending draft is taken before the save so one edit saves once.
  const [pending] = useState(createDraftCommit);
  const [error, setError] = useState<string | null>(null);
  const { label, rule } = SETTING_FIELDS[field];
  const locked = fieldLocked(t, field);
  const labelId = `setting-${field}`;

  const commit = async () => {
    const outcome = await pending.commit(async (text) => {
      const change = settingChange(t, field, text);
      if (change.kind === "error") {
        setError(change.error);
        return false;
      }
      setError(null);
      return change.kind === "none" || (await apply(change.step));
    });
    // Saved: show the event's value again, or whatever was typed while the save ran.
    if (outcome === "saved") setDraft(pending.text());
  };

  return (
    <View className="gap-1.5">
      <Text variant="label" nativeID={labelId}>
        {label}
      </Text>
      <Input
        value={draft ?? String(t[field])}
        onChangeText={(text) => {
          setDraft(text);
          pending.typed(text);
          // Once a reason shows, it follows the typing, so it goes as soon as the value is fixed.
          if (error) {
            const change = settingChange(t, field, text);
            setError(change.kind === "error" ? change.error : null);
          }
        }}
        onBlur={() => void commit()}
        onSubmitEditing={() => void commit()}
        editable={!locked}
        keyboardType={rule.money ? "numbers-and-punctuation" : "number-pad"}
        returnKeyType="done"
        selectTextOnFocus
        aria-labelledby={labelId}
        accessibilityHint={locked && lockedNote ? lockedNote : undefined}
      />
      {error ? (
        <Text role="alert" className="text-small font-semibold text-destructive">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * When play starts, shown on the sign-up link, the live page and the board. Commits on Return and
 * on blur, once (createDraftCommit), as the money fields do; emptying it takes the time off.
 */
function StartTimeInput({ t, apply }: { t: Tournament; apply: Apply }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [pending] = useState(createDraftCommit);
  const [error, setError] = useState<string | null>(null);
  const labelId = "setting-startTime";

  const commit = async () => {
    const outcome = await pending.commit(async (text) => {
      const change = startTimeChange(t, text);
      if (change.kind === "error") {
        setError(change.error);
        return false;
      }
      setError(null);
      return change.kind === "none" || (await apply(change.step));
    });
    if (outcome === "saved") setDraft(pending.text());
  };

  return (
    <View className="gap-1.5">
      <Text variant="label" nativeID={labelId}>
        {START_TIME_LABEL}
      </Text>
      <Input
        value={draft ?? startTimeShown(t)}
        onChangeText={(text) => {
          setDraft(text);
          pending.typed(text);
          if (error) {
            const change = startTimeChange(t, text);
            setError(change.kind === "error" ? change.error : null);
          }
        }}
        onBlur={() => void commit()}
        onSubmitEditing={() => void commit()}
        placeholder="7:30 PM"
        keyboardType="numbers-and-punctuation"
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={12}
        returnKeyType="done"
        aria-labelledby={labelId}
      />
      {error ? (
        <Text role="alert" className="text-small font-semibold text-destructive">
          {error}
        </Text>
      ) : (
        <Text variant="muted">{START_TIME_HINT}</Text>
      )}
    </View>
  );
}
