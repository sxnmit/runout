// /drills/log: log a practice session, or edit one with ?session=<id> (X1). ?drill=<id> starts
// the form with that drill. The day, one score per drill tried, and notes; checked with the
// server's own rules before it is sent.
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import type { LibraryDrill } from "@runout/domain/drills";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { Field, FieldError, Notice, SignInCard, practice, useLoad } from "@/components/drills/parts";
import { MAX_ROWS, NOTES_CHARS, emptySessionForm, errorsFor, newRow, sessionBody, sessionForm, valueHint, type Errors, type SessionForm } from "@/components/drills/logic";
import { useSession } from "@/lib/use-session";
import { cn } from "@/lib/utils";

export default function LogScreen() {
  const params = useLocalSearchParams<{ drill?: string; session?: string }>();
  const session = useSession();
  const editing = typeof params.session === "string" && params.session ? params.session : null;
  return (
    <Screen>
      <Text variant="h1">{editing ? "Edit session" : "Log a session"}</Text>
      {session.status === "loading" ? <Text variant="muted">Checking your sign-in</Text> : null}
      {session.status === "out" || session.status === "off" ? <SignInCard what="log your practice" /> : null}
      {session.status === "in" ? <Loader sessionId={editing} drillId={typeof params.drill === "string" ? params.drill : ""} /> : null}
    </Screen>
  );
}

function Loader({ sessionId, drillId }: { sessionId: string | null; drillId: string }) {
  const { loaded: lib } = useLoad(practice.library);
  const readSession = useCallback(() => practice.session(sessionId ?? ""), [sessionId]);
  const { loaded: old } = useLoad(sessionId ? readSession : null);
  if (lib.state === "error") return <Notice tone="danger">{lib.message}</Notice>;
  if (sessionId && old.state === "error") return <Notice tone="danger">{old.message}</Notice>;
  if (lib.state === "loading" || (sessionId && old.state === "loading")) return <Text variant="muted">Loading</Text>;
  const start = sessionId && old.state === "ok" ? sessionForm(old.data) : emptySessionForm(new Date(), drillId);
  return <SessionEditor key={sessionId ?? "new"} sessionId={sessionId} drills={lib.data.drills} start={start} />;
}

function SessionEditor({ sessionId, drills, start }: { sessionId: string | null; drills: LibraryDrill[]; start: SessionForm }) {
  const router = useRouter();
  const [form, setForm] = useState<SessionForm>(start);
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const byId = useMemo(() => new Map(drills.map((d) => [d.id, d])), [drills]);
  const setRow = (key: string, change: Partial<{ drillId: string; value: string }>) => setForm((f) => ({ ...f, rows: f.rows.map((r) => (r.key === key ? { ...r, ...change } : r)) }));
  const done = () => router.replace("/drills");

  const save = async () => {
    const ready = sessionBody(form, drills, new Date());
    if (!ready.ok) return setErrors(ready.errors);
    setErrors({});
    setSaving(true);
    const r = sessionId ? await practice.editSession(sessionId, ready.body) : await practice.createSession(ready.body);
    setSaving(false);
    if (r.ok) return done();
    setErrors(errorsFor(r.field ?? "", r.message, form));
  };

  return (
    <View className="gap-4">
      <Field label="Day" hint="YYYY-MM-DD" value={form.practisedOn} onChangeText={(practisedOn) => setForm((f) => ({ ...f, practisedOn }))} error={errors.practisedOn} autoCapitalize="none" />
      {form.rows.map((row, i) => (
        <ScoreRow
          key={row.key}
          index={i}
          drills={drills}
          drill={byId.get(row.drillId) ?? null}
          drillId={row.drillId}
          value={row.value}
          error={errors[row.key]}
          onPick={(drillId) => setRow(row.key, { drillId })}
          onValue={(value) => setRow(row.key, { value })}
          onRemove={form.rows.length > 1 ? () => setForm((f) => ({ ...f, rows: f.rows.filter((r) => r.key !== row.key) })) : null}
        />
      ))}
      {form.rows.length < MAX_ROWS ? (
        <Button variant="outline" onPress={() => setForm((f) => ({ ...f, rows: [...f.rows, newRow()] }))}>
          <Text>Add another drill</Text>
        </Button>
      ) : null}
      {errors.scores ? <FieldError message={errors.scores} /> : null}
      <Field label="Notes (optional)" value={form.notes} onChangeText={(notes) => setForm((f) => ({ ...f, notes }))} multiline maxLength={NOTES_CHARS} error={errors.notes} />
      {errors[""] ? <FieldError message={errors[""]} /> : null}
      <View className="flex-row flex-wrap gap-2">
        <Button onPress={() => void save()} disabled={saving}>
          <Text>{saving ? "Saving" : sessionId ? "Save changes" : "Save session"}</Text>
        </Button>
        <Button variant="outline" onPress={() => (router.canGoBack() ? router.back() : done())}>
          <Text>Cancel</Text>
        </Button>
      </View>
    </View>
  );
}

type RowProps = {
  index: number;
  drills: LibraryDrill[];
  drill: LibraryDrill | null;
  drillId: string;
  value: string;
  error?: string;
  onPick: (id: string) => void;
  onValue: (v: string) => void;
  onRemove: (() => void) | null;
};

function ScoreRow({ index, drills, drill, drillId, value, error, onPick, onValue, onRemove }: RowProps) {
  const [picking, setPicking] = useState(!drillId);
  // A row filled in from an old session whose drill was deleted since.
  const gone = drillId && !drill;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Score {index + 1}</CardTitle>
      </CardHeader>
      <CardContent className="gap-3">
        <Pressable role="button" aria-expanded={picking} onPress={() => setPicking((p) => !p)} className="min-h-11 justify-center rounded-control border border-input bg-card px-3">
          <Text className={cn(!drill && "text-muted-foreground")}>{drill ? drill.name : gone ? "A deleted drill (remove this score)" : "Pick a drill"}</Text>
        </Pressable>
        {picking ? (
          <View role="radiogroup" aria-label={`Drill for score ${index + 1}`} className="gap-1">
            {drills.map((d) => (
              <Pressable key={d.id} role="radio" aria-checked={d.id === drillId} onPress={() => {
                  onPick(d.id);
                  setPicking(false);
                }} className={cn("min-h-11 justify-center rounded-control px-3", d.id === drillId && "bg-accent")}>
                <Text variant="small">{d.name}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        <View className="gap-2">
          <Text variant="label">{drill ? valueHint(drill) : "Score"}</Text>
          <Input
            accessibilityLabel={`Score ${index + 1} value`}
            value={value}
            onChangeText={onValue}
            keyboardType={drill?.scoreKind === "time" ? "numbers-and-punctuation" : "number-pad"}
            aria-invalid={error ? true : undefined}
          />
          {error ? <FieldError message={error} /> : null}
        </View>
        {onRemove ? (
          <Button variant="ghost" size="sm" onPress={onRemove} aria-label={`Remove score ${index + 1}`}>
            <Text>Remove</Text>
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}
