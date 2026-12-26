// The drills screens' building blocks (PL12), on the kit's React Native Reusables parts
// (Button, Card, Input, Text) and its dark tokens. Only the small pieces the kit has no part
// for live here: a choice chip, a labelled field, a status pill, the progress bars.
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, View } from "react-native";
import type { DrillProgress, LibraryDrill } from "@runout/domain/drills";
import type { SessionReply } from "@runout/api/contract";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { api, type ApiCall } from "@/lib/api";
import { cn } from "@/lib/utils";
import { practiceClient } from "./client";
import { CHART_POINTS, LEVEL_NAMES, SKILL_NAMES, TREND_WORDS, averageLabel, bars, drillScreen, scoreLabel, scoringLabel } from "./logic";

/** The app's practice calls. */
export const practice = practiceClient(api);

/** A screen's read: loading, the data, or the server's words. `read` must be stable (a module function); it runs again each time the screen comes back into view. */
export type Loaded<T> = { state: "loading" } | { state: "ok"; data: T } | { state: "error"; message: string; code: string };

export function useLoad<T>(read: (() => Promise<ApiCall<T>>) | null) {
  const [loaded, setLoaded] = useState<Loaded<T>>({ state: "loading" });
  const reload = useCallback(async () => {
    if (!read) return;
    const r = await read();
    setLoaded(r.ok ? { state: "ok", data: r.data } : { state: "error", message: r.message, code: r.code });
  }, [read]);
  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );
  return { loaded, reload, setLoaded };
}

/** One choice of a few (skill, level, scoring): a pill that reads as a radio button. */
export function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      role="radio"
      aria-checked={selected}
      onPress={onPress}
      className={cn("min-h-11 justify-center rounded-full border px-4", selected ? "border-primary bg-accent" : "border-input bg-card")}
    >
      <Text className={cn("text-small", selected ? "font-semibold text-foreground" : "text-muted-foreground")}>{label}</Text>
    </Pressable>
  );
}

export function Choices<T extends string>({ label, options, value, onChange, error }: { label: string; options: readonly { value: T; label: string }[]; value: string; onChange: (v: T) => void; error?: string }) {
  return (
    <View className="gap-2">
      <Text variant="label">{label}</Text>
      <View role="radiogroup" aria-label={label} className="flex-row flex-wrap gap-2">
        {options.map((o) => (
          <Chip key={o.value} label={o.label} selected={o.value === value} onPress={() => onChange(o.value)} />
        ))}
      </View>
      {error ? <FieldError message={error} /> : null}
    </View>
  );
}

export function FieldError({ message }: { message: string }) {
  return (
    <Text role="alert" className="text-small text-status-danger">
      {message}
    </Text>
  );
}

/** A labelled text box with its error under it. */
export function Field({ label, error, hint, ...props }: React.ComponentProps<typeof Input> & { label: string; error?: string; hint?: string }) {
  return (
    <View className="gap-2">
      <Text variant="label">{label}</Text>
      <Input accessibilityLabel={label} aria-invalid={error ? true : undefined} className={cn(error && "border-destructive")} {...props} />
      {hint && !error ? <Text variant="caption">{hint}</Text> : null}
      {error ? <FieldError message={error} /> : null}
    </View>
  );
}

const PILL = { accent: "border-primary text-primary", ok: "border-status-ok text-status-ok", warn: "border-status-caution text-status-caution", quiet: "border-border text-muted-foreground" } as const;

export function Pill({ tone, children }: { tone: keyof typeof PILL; children: string }) {
  return (
    <View className={cn("self-start rounded-full border px-2 py-1", PILL[tone])}>
      <Text className={cn("text-caption font-semibold", PILL[tone])}>{children}</Text>
    </View>
  );
}

/** A plain message box: a problem from the server or a note after an action. */
export function Notice({ tone = "quiet", children }: { tone?: "quiet" | "danger" | "ok"; children: string }) {
  return (
    <View role={tone === "danger" ? "alert" : undefined} aria-live="polite" className={cn("rounded-box border px-4 py-3", tone === "danger" ? "border-status-danger" : tone === "ok" ? "border-status-ok" : "border-border")}>
      <Text className="text-small">{children}</Text>
    </View>
  );
}

/** Shown instead of a signed-in part of the drills screens. */
export function SignInCard({ what }: { what: string }) {
  const router = useRouter();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Sign in to {what}</CardTitle>
        <CardDescription>The built-in drills are open to everyone. Your own drills, practice log and progress need a Runout account.</CardDescription>
      </CardHeader>
      <CardFooter>
        <Button onPress={() => router.push("/account")}>
          <Text>Sign in</Text>
        </Button>
      </CardFooter>
    </Card>
  );
}

/** The drills hub's three sections, as a tab row. */
export function Segments<T extends string>({ value, options, onChange }: { value: T; options: readonly { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <View role="tablist" className="flex-row rounded-control border border-border bg-card p-1">
      {options.map((o) => (
        <Pressable key={o.value} role="tab" aria-selected={o.value === value} onPress={() => onChange(o.value)} className={cn("min-h-11 flex-1 items-center justify-center rounded-control", o.value === value && "bg-raised")}>
          <Text className={cn("text-small", o.value === value ? "font-semibold text-foreground" : "text-muted-foreground")}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function DrillCard({ drill }: { drill: LibraryDrill }) {
  const router = useRouter();
  const own = drill.kind === "custom";
  return (
    <Pressable role="button" aria-label={`${drill.name}, ${SKILL_NAMES[drill.skill]}, ${scoringLabel(drill)}`} onPress={() => router.push(drillScreen(drill.id))}>
      <Card className="gap-2">
        <CardHeader>
          <View className="flex-row items-start justify-between gap-2">
            <CardTitle className="flex-1">{drill.name}</CardTitle>
            <Pill tone={own ? "accent" : "quiet"}>{own ? (drill.shared ? "Yours, shared" : "Yours") : "Built in"}</Pill>
          </View>
          <CardDescription>
            {SKILL_NAMES[drill.skill]} · {LEVEL_NAMES[drill.level]} · {scoringLabel(drill)}
          </CardDescription>
        </CardHeader>
      </Card>
    </Pressable>
  );
}

/** Two buttons in place of one, so a delete takes a second tap. */
export function ConfirmDelete({ question, action, onConfirm }: { question: string; action: string; onConfirm: () => void | Promise<void> }) {
  const [asking, setAsking] = useState(false);
  if (!asking)
    return (
      <Button variant="ghost" onPress={() => setAsking(true)}>
        <Text className="text-status-danger">Delete</Text>
      </Button>
    );
  return (
    <View role="group" aria-label={question} className="gap-2">
      <Text variant="small">{question}</Text>
      <View className="flex-row gap-2">
        <Button variant="destructive" onPress={() => void onConfirm()}>
          <Text>{action}</Text>
        </Button>
        <Button variant="outline" onPress={() => setAsking(false)}>
          <Text>Keep it</Text>
        </Button>
      </View>
    </View>
  );
}

export function SessionCard({ session, onDelete }: { session: SessionReply; onDelete: () => Promise<void> }) {
  const router = useRouter();
  return (
    <Card>
      <CardHeader>
        <CardTitle>{session.practisedOn}</CardTitle>
        {session.notes ? <CardDescription>{session.notes}</CardDescription> : null}
      </CardHeader>
      <CardContent className="gap-1">
        {session.scores.map((s, i) => (
          <View key={`${s.drillId}:${i}`} className="flex-row justify-between gap-2">
            <Text variant="small" className="flex-1">
              {s.drillName}
            </Text>
            <Text variant="small" className="font-semibold">
              {scoreLabel(s)}
            </Text>
          </View>
        ))}
      </CardContent>
      <CardFooter className="flex-wrap">
        <Button variant="outline" size="sm" onPress={() => router.push(`/drills/log?session=${encodeURIComponent(session.id)}`)}>
          <Text>Edit</Text>
        </Button>
        <ConfirmDelete question="Delete this session and its scores?" action="Delete session" onConfirm={onDelete} />
      </CardFooter>
    </Card>
  );
}

/** A drill's latest scores as bars, oldest on the left. Heights only: the numbers are in the card's words. */
function Bars({ progress }: { progress: DrillProgress }) {
  const points = progress.points.slice(-CHART_POINTS);
  const heights = bars(points, progress.scoreKind);
  return (
    <View role="img" aria-label={`${progress.drillName}: last ${points.length} scores, ${TREND_WORDS[progress.trend].toLowerCase()}`} className="h-12 flex-row items-end gap-1">
      {heights.map((h, i) => (
        <View key={i} className={cn("flex-1 rounded-control", i === heights.length - 1 ? "bg-primary" : "bg-primary/40")} style={{ height: `${Math.round(h * 100)}%` }} />
      ))}
    </View>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View className="min-w-20 flex-1 gap-1">
      <Text variant="caption">{label}</Text>
      <Text className="font-semibold">{value}</Text>
    </View>
  );
}

export function ProgressCard({ progress: p }: { progress: DrillProgress }) {
  return (
    <Card>
      <CardHeader>
        <View className="flex-row items-start justify-between gap-2">
          <CardTitle className="flex-1">{p.drillName}</CardTitle>
          <Pill tone={p.trend === "up" ? "ok" : p.trend === "down" ? "warn" : "quiet"}>{TREND_WORDS[p.trend]}</Pill>
        </View>
      </CardHeader>
      <CardContent className="gap-4">
        <View className="flex-row flex-wrap gap-3">
          <Stat label="Tries" value={String(p.tries)} />
          <Stat label="Best" value={scoreLabel({ ...p, value: p.best })} />
          <Stat label="Latest" value={scoreLabel({ ...p, value: p.latest })} />
          <Stat label="Recent average" value={averageLabel(p.scoreKind, p.recentAverage)} />
        </View>
        {p.points.length > 1 ? <Bars progress={p} /> : null}
      </CardContent>
    </Card>
  );
}
