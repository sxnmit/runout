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
  type SettingField,
} from "@/components/director/payouts/payouts-view";
import { Block, ListCard, ListRow, Num, Overline } from "@/components/pool/bits";
import { Meter, ReceiptLine } from "@/components/scoreboard";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

type Apply = (step: (t: Tournament) => Tournament, opts?: { undoable?: boolean }) => Promise<boolean>;

export default function PayoutsTab() {
  const event = useOpenDirectorEvent<Tournament>();
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  const [problem, setProblem] = useState<string | null>(null);
  // Settings sit open while the event is being set up, and fold away once play starts.
  const [settingsOpen, setSettingsOpen] = useState<boolean | null>(null);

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

  const showSettings = settingsOpen ?? t.status === "setup";
  const collected = view.lines[2];

  return (
    <Screen className="pt-4">
      {result ? <ResultCard result={result} /> : null}

      {/* The big element: the prize ladder in scoreboard numerals, as a receipt would lead with the total. */}
      <View className="gap-4 rounded-box border border-border bg-card px-4 py-5">
        {/* Prize money over the places that share it, with the sum that makes it, so the card adds up:
            entries less your cut is the prize money, and 1st plus 2nd (or the split) is that. */}
        <View className="gap-0.5">
          <View className="flex-row items-baseline justify-between gap-3">
            <Overline>Prize money</Overline>
            <Num className="text-subhead text-foreground">${view.prizeMoney.amount}</Num>
          </View>
          <Text variant="muted" className="text-right" style={{ fontVariant: ["tabular-nums"] }}>
            {view.prizeMoney.from}
          </Text>
        </View>
        {view.split ? (
          <View aria-label="Prize split" className="gap-1">
            <Text variant="muted">{view.split.heading}</Text>
            <Num className="text-display tracking-tight text-primary">${view.split.each}</Num>
            <Text variant="muted">{view.split.line}</Text>
          </View>
        ) : view.places ? (
          <View aria-label="Prizes" className="gap-3">
            {view.places.map((line, i) => (
              <View key={line.label} className="flex-row items-baseline justify-between gap-3">
                <Text className={cn("shrink", i === 0 ? "text-body font-semibold text-foreground" : "text-body text-muted-foreground")}>{line.label}</Text>
                <Num numberOfLines={1} className={cn("tracking-tight", i === 0 ? "text-display text-primary" : "text-title text-foreground")}>
                  ${line.amount}
                </Num>
              </View>
            ))}
          </View>
        ) : null}
      </View>

      <Block title="Money in">
        <ListCard>
          {view.lines.map((line, i) => (
            <ReceiptLine key={line.label} label={line.label} amount={`$${line.amount}`} last={i === view.lines.length - 1} />
          ))}
          <View className="px-4 pb-4 pt-1">
            <Meter share={view.payouts.entrants > 0 ? view.payouts.paidCount / view.payouts.entrants : 0} label={collected.label} />
          </View>
        </ListCard>
      </Block>
      {view.otherFeeNote ? <Text variant="muted">{view.otherFeeNote}</Text> : null}
      {view.owingNote ? <Text className="text-small font-semibold text-status-caution">{view.owingNote}</Text> : null}

      {problem ? (
        <Text role="alert" className="text-small font-semibold text-destructive">
          {problem}
        </Text>
      ) : null}

      <PaidList t={t} apply={apply} />

      <View className="overflow-hidden rounded-box border border-border bg-card">
        <Pressable
          role="button"
          aria-expanded={showSettings}
          onPress={() => setSettingsOpen(!showSettings)}
          className="min-h-12 flex-row items-center justify-between gap-3 px-4 py-3 active:bg-raised"
        >
          <View className="shrink gap-0.5">
            <Text className="text-subhead font-semibold" role="heading" aria-level={2}>
              Event settings
            </Text>
            <Text variant="muted" style={{ fontVariant: ["tabular-nums"] }}>
              ${t.entryFee} entry · ${t.houseFee} your cut · {t.firstPct}% to 1st · {t.tables} {t.tables === 1 ? "table" : "tables"}
            </Text>
          </View>
          <Text className="text-small font-semibold text-primary">{showSettings ? "Hide" : "Edit"}</Text>
        </Pressable>
        {showSettings ? (
          <View className="gap-4 border-t border-border p-4">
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
              className={cn("min-h-11 flex-row items-center justify-between gap-3", !view.deposit.canToggle && "opacity-50")}
            >
              <Text className="flex-1">Deposit needed to hold a spot</Text>
              <View
                className={cn("h-7 w-12 justify-center rounded-full px-0.5", view.deposit.on ? "items-end bg-status-ok" : "items-start border border-edge bg-raised")}
                aria-hidden
              >
                <View className={cn("h-6 w-6 rounded-full", view.deposit.on ? "bg-background" : "bg-edge")} />
              </View>
              <Text className="w-8 text-right text-small font-semibold">{view.deposit.on ? "On" : "Off"}</Text>
            </Pressable>
            <Text variant="muted">{view.deposit.note}</Text>

            <SettingInput t={t} field="tables" apply={apply} lockedNote={null} />
          </View>
        ) : null}
      </View>

      {canFinish ? (
        <View className="gap-3 rounded-box border border-border bg-card p-4">
          <View className="gap-1">
            <Text className="text-subhead font-semibold">Finish by hand</Text>
            <Text variant="muted">Name the winner and runner-up when play ended at the hall without the last results entered.</Text>
          </View>
          <Button variant="outline" onPress={() => router.push(`/director/${encodeURIComponent(id)}/finish`)}>
            <Text>Finish the tournament</Text>
          </Button>
        </View>
      ) : null}
    </Screen>
  );
}

/** The web's WinnerBanner: the winner and runner-up with the note, or who split the prize. */
function ResultCard({ result }: { result: ResultView }) {
  if (result.kind === "ended") {
    return (
      <View role="status" aria-label="Result" className="gap-1 rounded-box border border-border bg-card px-4 py-4">
        <Overline className="text-primary">Ended early</Overline>
        <Text className="text-subhead font-semibold">{result.names.join(", ")}</Text>
        <Text variant="muted">{result.line}</Text>
        {result.reason ? <Text>{result.reason}</Text> : null}
      </View>
    );
  }
  return (
    <View role="status" aria-label="Result" className="gap-1 rounded-box border border-border bg-card px-4 py-4">
      <Overline className="text-primary">Winner</Overline>
      <Text className="text-title font-bold tracking-tight" numberOfLines={2}>
        {result.winner}
      </Text>
      {result.runnerUp ? <Text variant="muted">Runner-up: {result.runnerUp}</Text> : null}
      {result.note ? <Text>{result.note}</Text> : null}
    </View>
  );
}

/** Who has paid at the door. Director only: players never see it, and it isn't an Undo step. */
function PaidList({ t, apply }: { t: Tournament; apply: Apply }) {
  const rows = paidRows(t);
  if (rows.length === 0) return null;
  return (
    <Block title="Who has paid" aside="Only you see this">
      <ListCard>
        {rows.map((row, i) => (
          <Pressable
            key={row.id}
            role="switch"
            aria-checked={row.paid}
            aria-label={`${row.name}, ${row.label}`}
            onPress={() => void apply(paidStep(row.id, !row.paid), PAID_OPTS)}
            className="active:bg-raised"
          >
            <ListRow last={i === rows.length - 1} dense>
              <Text className="flex-1 text-body" numberOfLines={1}>
                {row.name}
              </Text>
              {row.paid ? (
                <Text className="text-small font-bold text-status-ok">✓ {row.label}</Text>
              ) : (
                <View className="min-h-8 justify-center rounded-full border border-edge px-3">
                  <Text className="text-small font-semibold text-muted-foreground">{row.label}</Text>
                </View>
              )}
            </ListRow>
          </Pressable>
        ))}
      </ListCard>
      <Text variant="caption">A note of entries taken at the door. Tap a name to mark it.</Text>
    </Block>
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
