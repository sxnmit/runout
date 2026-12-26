// "Run this again" on the phone (docs/decisions/0045-run-this-again.md): the review screen for
// next week's event, as the web's (apps/events/components/run-again.tsx). Nothing is made, kept
// or sent until the director taps "Make the new event". The rule and every word are
// @runout/domain/director/run-again's; the calls are lib/director/run-again.ts's.
import {
  canRunAgain,
  CO_DIRECTORS,
  copiedSettings,
  isTeamEvent,
  LEFT_BEHIND,
  NOT_AGAIN,
  pickProblems,
  readCarried,
  runAgain,
  startOpen,
  suggestedDate,
  type AgainEvent,
  type DoneLine,
  type Found,
  type PickProblems,
} from "@runout/domain/director/run-again";
import { upgrade, type Tournament } from "@runout/domain/engine";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import { todayDate } from "@/components/director/create/create-event";
import { shareSheet } from "@/components/director/export/share-sheet";
import { eventLinks } from "@/components/director/share/links";
import { shareTeamLink, teamLinks } from "@/components/director/team/team-view";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { directorPath } from "@/lib/director/events-here";
import { phoneReads, phoneRunAgain, type PhoneDeps } from "@/lib/director/run-again";
import { appRunAgainDeps } from "@/lib/director/run-again-app";
import { cn } from "@/lib/utils";

const NOT_HERE = "This event isn't on this phone. Open it from its director link first, then run it again from there.";

type Done = { id: string; key: string; kind: "lives" | "team"; name: string; date: string; published: boolean; lines: DoneLine[] };

const readable = (t: AgainEvent): AgainEvent => (isTeamEvent(t) ? t : upgrade(t as Tournament));
const openPath = (kind: "lives" | "team", id: string) => (kind === "team" ? directorPath(id, "team") : `${directorPath(id)}/players`);

export default function RunAgainScreen() {
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  const deps = useMemo(() => appRunAgainDeps(), []);
  const [source, setSource] = useState<AgainEvent | null | "loading">("loading");
  const [done, setDone] = useState<Done | null>(null);
  const today = todayDate();

  useEffect(() => {
    let live = true;
    void deps.store
      .load<AgainEvent>(id)
      .then((s) => live && setSource(s ? readable(s.t) : null))
      .catch(() => live && setSource(null));
    return () => {
      live = false;
    };
  }, [deps, id]);

  return (
    <Screen>
      <View className="gap-1">
        <Text variant="caption" className="font-semibold uppercase text-primary">
          Run this again
        </Text>
        <Text variant="h1">{done ? (done.published ? `${done.name} is ready` : `${done.name} is saved here`) : source && source !== "loading" ? `Next ${source.name}` : "Run this again"}</Text>
      </View>
      {done ? (
        <DoneView done={done} />
      ) : source === "loading" ? (
        <Text variant="muted">Loading</Text>
      ) : source === null ? (
        <Warn text={NOT_HERE} />
      ) : !canRunAgain(source, today) ? (
        <Warn text={NOT_AGAIN} />
      ) : (
        <Review source={source} today={today} deps={deps} onDone={setDone} />
      )}
    </Screen>
  );
}

function Warn({ text }: { text: string }) {
  return (
    <Text role="alert" className="text-small font-semibold text-status-caution">
      {text}
    </Text>
  );
}

function Field({ label, value, onChange, error, hint, keyboard }: { label: string; value: string; onChange: (v: string) => void; error?: string; hint?: string; keyboard?: "numbers-and-punctuation" }) {
  return (
    <View className="gap-1.5">
      <Text variant="label">{label}</Text>
      <Input
        value={value}
        onChangeText={onChange}
        aria-label={label}
        aria-invalid={error ? true : undefined}
        keyboardType={keyboard ?? "default"}
        autoCorrect={false}
        className={cn(error && "border-destructive")}
      />
      {error ? (
        <Text role="alert" className="text-small font-semibold text-destructive">
          {error}
        </Text>
      ) : hint ? (
        <Text variant="muted">{hint}</Text>
      ) : null}
    </View>
  );
}

function Review({ source, today, deps, onDone }: { source: AgainEvent; today: string; deps: PhoneDeps; onDone: (d: Done) => void }) {
  const [name, setName] = useState(source.name);
  const [date, setDate] = useState(() => suggestedDate(source.date, today));
  const [found, setFound] = useState<Found | null>(null);
  const [open, setOpen] = useState(false);
  const [problems, setProblems] = useState<PickProblems>({});
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const copied = useMemo(() => copiedSettings(source), [source]);
  const kind = isTeamEvent(source) ? "team" : "lives";

  useEffect(() => {
    let live = true;
    void readCarried(phoneReads(deps), source).then((f) => {
      if (!live) return;
      setFound(f);
      setOpen(startOpen(f.carried));
    });
    return () => {
      live = false;
    };
  }, [deps, source]);

  const make = async () => {
    if (!found || busy) return;
    const shown = pickProblems({ name, date }, today);
    setProblems(shown);
    if (shown.name || shown.date) return;
    setBusy(true);
    setMessage(null);
    const r = await runAgain(phoneRunAgain(deps), source, { name, date, openSignups: open }, found.carried, today);
    setBusy(false);
    if (!r.ok) {
      setProblems(r.problems);
      setMessage(r.message);
      return;
    }
    onDone({ id: r.id, key: r.key, kind: r.kind, name: name.trim(), date: date.trim(), published: r.published, lines: [...found.unread.map((text) => ({ ok: false, text })), ...r.lines] });
  };

  const signups = found?.carried.signups ?? null;
  const hall = found?.carried.hall ?? null;
  const spots = signups && kind === "lives" ? (signups.cap == null ? "No limit, like last time" : `${signups.cap} spots, like last time`) : "Teams ask for a spot, like last time";
  return (
    <View className="gap-4">
      <Text variant="muted">Same settings as last time. Check them, pick the date, then make it.</Text>
      <Card>
        <CardContent className="gap-4 pt-6">
          <Field label="Name" value={name} onChange={setName} error={problems.name} />
          <Field label="Date" value={date} onChange={setDate} error={problems.date} hint="Year, month, day, like 2026-12-23." keyboard="numbers-and-punctuation" />
          {found === null ? (
            <Text variant="muted" role="status">
              Checking last time&apos;s sign-ups and hall
            </Text>
          ) : (
            <>
              {signups ? (
                <Pressable
                  role="switch"
                  aria-checked={open}
                  aria-label="Open sign-ups as soon as it's made"
                  onPress={() => setOpen(!open)}
                  className="min-h-11 flex-row items-center justify-between gap-3 rounded-control border border-input bg-card px-3 py-2 active:bg-accent"
                >
                  <View className="flex-1 gap-0.5">
                    <Text className="font-semibold">Open sign-ups as soon as it&apos;s made</Text>
                    <Text variant="muted">{spots}</Text>
                  </View>
                  <View className={cn("rounded-full px-3 py-1", open ? "bg-primary" : "bg-secondary")}>
                    <Text className={cn("text-small font-semibold", open ? "text-primary-foreground" : "text-muted-foreground")}>{open ? "On" : "Off"}</Text>
                  </View>
                </Pressable>
              ) : null}
              {hall ? <Text variant="small">At {hall.venueName}, like last time.</Text> : null}
              {found.unread.map((u) => (
                <Warn key={u} text={u} />
              ))}
            </>
          )}
          {message ? <Warn text={message} /> : null}
          <Button size="lg" onPress={make} disabled={found === null || busy}>
            <Text>{busy ? "Making it" : "Make the new event"}</Text>
          </Button>
          <Button variant="ghost" onPress={() => router.back()}>
            <Text>Back to {source.name}</Text>
          </Button>
        </CardContent>
      </Card>
      <View className="gap-2">
        <Text variant="label">Copied from last time</Text>
        <Card>
          <CardContent className="gap-0 py-1">
            {copied.map((l, i) => (
              <View key={l.label} className={cn("min-h-11 flex-row items-center justify-between gap-3 py-2", i > 0 && "border-t border-border")}>
                <Text variant="muted">{l.label}</Text>
                <Text className="flex-1 text-right font-semibold">{l.value}</Text>
              </View>
            ))}
          </CardContent>
        </Card>
        <Text variant="muted">{LEFT_BEHIND}</Text>
        <Text variant="muted">{CO_DIRECTORS}</Text>
      </View>
    </View>
  );
}

function DoneView({ done }: { done: Done }) {
  const [said, setSaid] = useState<string | null>(null);
  const link = done.kind === "team" ? teamLinks(done.id, done.key).director : eventLinks(done.id, done.key).director;
  return (
    <View className="gap-4">
      <Text variant="muted">{done.date ? done.date : "No date"}. No players yet.</Text>
      {done.lines.length > 0 ? (
        <Card>
          <CardContent className="gap-3 pt-6" role="status">
            {done.lines.map((l) => (
              <View key={l.text} className="flex-row gap-3">
                <Text className={cn("w-12 text-caption font-bold", l.ok ? "text-status-ok" : "text-status-caution")}>{l.ok ? "DONE" : "CHECK"}</Text>
                <Text className="flex-1">{l.text}</Text>
              </View>
            ))}
          </CardContent>
        </Card>
      ) : null}
      <Button size="lg" onPress={() => router.replace(openPath(done.kind, done.id))}>
        <Text>{done.kind === "team" ? "Open it" : "Open it and add players"}</Text>
      </Button>
      <Button variant="outline" onPress={async () => setSaid(await shareTeamLink(shareSheet, link))}>
        <Text>Share the new director link</Text>
      </Button>
      {said ? <Text variant="muted">{said}</Text> : null}
      <Text variant="muted">Last week&apos;s director link only opens last week&apos;s event, so co-directors need this one.</Text>
    </View>
  );
}
