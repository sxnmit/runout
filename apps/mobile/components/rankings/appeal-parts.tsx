// The appeal pieces (journeys R5 and R6), built from the kit's parts and kit colours only.
// The words and every check come from ./appeals.ts.
import { useState } from "react";
import { View } from "react-native";
import type { AppealReply } from "@runout/api/rankings";
import { Badge } from "@/components/finder/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { cantUphold, confirmWords, decidedWords, decisionBody, fixChoices, matchDetail, matchTitle, MAX_REASON, MY_APPEALS_WORDS, myAppealLine, STATUS_LABEL, STATUS_TONE, type Fix, type MyAppealsView } from "./appeals";
import { decideAppeal } from "./calls";
import { dateText } from "./model";
import { Chip, StateCard } from "./parts";

/** A small status badge: Appeal open, upheld or rejected. */
export function AppealBadge({ a, prefix = "" }: { a: Pick<AppealReply, "status">; prefix?: string }) {
  const label = `${prefix}${prefix ? STATUS_LABEL[a.status].toLowerCase() : STATUS_LABEL[a.status]}`;
  return (
    <Badge variant={STATUS_TONE[a.status]} aria-label={label}>
      <Text>{label}</Text>
    </Badge>
  );
}

/** R6: the player's own appeals on their profile, newest first, each with its outcome and the director's note. */
export function MyAppealsCard({ view, onRetry, busy }: { view: MyAppealsView; onRetry: () => void; busy: boolean }) {
  if (view.kind === "off" || view.kind === "empty") return null;
  if (view.kind === "loading") return <StateCard title="Loading your appeals" />;
  if (view.kind === "error") return <StateCard title="Couldn't load your appeals" message={view.message} onRetry={onRetry} busy={busy} />;
  return (
    <View className="gap-2">
      <Text variant="h2">{MY_APPEALS_WORDS.title}</Text>
      <Card className="gap-0 py-0" role="list" aria-label="Your appeals, newest first">
        {view.appeals.map((a, i) => {
          const line = myAppealLine(a);
          return (
            <View key={a.id} role="listitem" aria-label={line.spoken} className={cn("gap-2 px-4 py-3", i < view.appeals.length - 1 && "border-b border-border")}>
              <View className="flex-row items-start justify-between gap-3">
                <View className="min-w-0 flex-1 gap-1">
                  <Text className="font-semibold">{line.title}</Text>
                  <Text variant="caption">{line.detail}</Text>
                </View>
                <AppealBadge a={a} />
              </View>
              <Text variant="small">You said: &ldquo;{line.reason}&rdquo;</Text>
              <Text variant="small" className={a.status === "open" ? "text-muted-foreground" : undefined}>
                {line.body}
              </Text>
              {line.note && (
                <View className="gap-1 rounded-control border border-border bg-secondary px-3 py-2">
                  <Text variant="caption">Hall&apos;s reason</Text>
                  <Text variant="small">{line.note}</Text>
                </View>
              )}
              <Text variant="caption">{line.when}</Text>
            </View>
          );
        })}
      </Card>
    </View>
  );
}

type Step = { kind: "edit" } | { kind: "confirm"; decision: "upheld" | "rejected" };

/**
 * R5: one open appeal on the desk. The director picks how to correct the result (when
 * upholding), writes a note, and confirms before anything is sent.
 */
export function DeskAppealCard({ a, onDecided, onStale }: { a: AppealReply; onDecided: (words: string) => void; onStale: () => void }) {
  const [fix, setFix] = useState<Fix | null>(null);
  const [note, setNote] = useState("");
  const [step, setStep] = useState<Step>({ kind: "edit" });
  const [error, setError] = useState<{ field: string | null; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const m = a.match;
  const choices = fixChoices(m);
  const blocked = cantUphold(m);
  const noteId = `note-${a.id}`;

  const ask = (decision: "upheld" | "rejected") => {
    const out = decisionBody(decision, fix, note, m);
    if (!out.ok) return setError({ field: out.field, message: out.problem });
    setError(null);
    setStep({ kind: "confirm", decision });
  };

  const send = async (decision: "upheld" | "rejected") => {
    setBusy(true);
    const r = await decideAppeal(api, a, decision, fix, note);
    setBusy(false);
    if (r.ok) return onDecided(decidedWords(decision, a));
    setStep({ kind: "edit" });
    setError({ field: r.field, message: r.message });
    // Someone else decided it first (or the match changed): the list reads itself again.
    if (r.code === "refused" || r.code === "not-found") onStale();
  };

  const confirm = step.kind === "confirm" ? confirmWords(step.decision, fix, a) : null;

  return (
    <Card aria-label={`${a.player.name} appealed ${matchTitle(m)}`}>
      <CardHeader className="gap-1">
        <View className="flex-row items-start justify-between gap-3">
          <CardTitle className="flex-1">{a.player.name || "A player"} appealed</CardTitle>
          <AppealBadge a={a} />
        </View>
        <Text className="font-semibold">{matchTitle(m)}</Text>
        <CardDescription>{matchDetail(m)}</CardDescription>
      </CardHeader>
      <CardContent className="gap-3">
        <View className="gap-1 rounded-control border border-border bg-secondary px-3 py-2">
          <Text variant="caption">Their reason, sent {dateText(a.openedAt)}</Text>
          <Text variant="small">&ldquo;{a.reason}&rdquo;</Text>
        </View>

        {confirm ? (
          <View className="gap-2 rounded-control border border-status-caution px-3 py-3" aria-live="polite">
            <Text variant="h3">{confirm.title}</Text>
            <Text variant="small">{confirm.body}</Text>
            <Text variant="caption">Your note: &ldquo;{note.trim()}&rdquo;</Text>
            <View className="flex-row flex-wrap gap-2">
              <Button size="sm" variant={step.kind === "confirm" && step.decision === "rejected" ? "outline" : "default"} disabled={busy} onPress={() => step.kind === "confirm" && send(step.decision)}>
                <Text>{busy ? "Saving" : confirm.action}</Text>
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onPress={() => setStep({ kind: "edit" })}>
                <Text>Back</Text>
              </Button>
            </View>
          </View>
        ) : (
          <>
            <View className="gap-2">
              <Text variant="label" nativeID={`fix-${a.id}`}>
                If you uphold it
              </Text>
              {blocked ? (
                <Text variant="small" className="text-muted-foreground">
                  {blocked}
                </Text>
              ) : (
                <View className="flex-row flex-wrap gap-2" role="radiogroup" aria-labelledby={`fix-${a.id}`}>
                  {choices.map((c) => (
                    <Chip key={c.value} label={c.label} selected={fix === c.value} onPress={() => setFix(c.value)} />
                  ))}
                </View>
              )}
            </View>
            <View className="gap-2">
              <Text variant="label" nativeID={`${noteId}-label`}>
                Note for the player and the record
              </Text>
              <Input
                value={note}
                onChangeText={setNote}
                maxLength={MAX_REASON}
                multiline
                className="min-h-16"
                textAlignVertical="top"
                aria-labelledby={`${noteId}-label`}
                aria-invalid={error?.field === "note"}
                placeholder="For example: checked the score sheet"
              />
            </View>
          </>
        )}

        {error && (
          <Text variant="small" className="text-destructive" role="alert">
            {error.message}
          </Text>
        )}
      </CardContent>
      {!confirm && (
        <CardFooter className="flex-row flex-wrap gap-2">
          <Button size="sm" disabled={busy || !!blocked} onPress={() => ask("upheld")}>
            <Text>Uphold</Text>
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onPress={() => ask("rejected")}>
            <Text>Reject</Text>
          </Button>
        </CardFooter>
      )}
    </Card>
  );
}
