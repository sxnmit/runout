// The new event form (DMS2, journey D1): name, date, entry fee, the house's cut, first place's
// share, tables and the deposit-to-hold note. Each field's reason shows once it has been left
// or Create was tapped, in the web's words (create-event.ts readCreateForm). Creating keeps the
// event on this phone and opens its Players tab; the first save goes on its own (DMS1's sync).
import { router } from "expo-router";
import { useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { START_TIME_HINT, START_TIME_LABEL } from "@runout/domain/start-time";
import { asSentence, createDefaults, createEvent, readCreateForm, type CreateFields, type FieldName } from "@/components/director/create/create-event";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { director } from "@/lib/director/device";
import { newKey, newSaveId, secureRandom } from "@/lib/random";
import { cn } from "@/lib/utils";
import { madeHere } from "@/lib/device-access-app";

// The kit's Input ref joins two TextInput types; only focus() is used here.
type Focusable = { focus?: () => void };

type FieldSpec = { name: FieldName; label: string; hint?: string; numeric?: boolean; placeholder?: string };

const FIELDS: FieldSpec[] = [
  { name: "name", label: "Name" },
  { name: "date", label: "Date", hint: "Year, month, day, like 2026-12-23. Leave it empty for no date.", placeholder: "2026-12-23" },
  { name: "startTime", label: START_TIME_LABEL, hint: START_TIME_HINT, placeholder: "7:30 PM" },
  { name: "entryFee", label: "Entry fee ($)", hint: "0 for a free event", numeric: true },
  { name: "houseFee", label: "Your cut each ($)", hint: "What the house keeps from each entry", numeric: true },
  { name: "firstPct", label: "1st gets (%)", hint: "Of the prize money. 2nd gets the rest.", numeric: true },
  { name: "tables", label: "Tables", numeric: true },
];

export function CreateEventForm() {
  const [fields, setFields] = useState<CreateFields>(() => createDefaults());
  const [checked, setChecked] = useState<Partial<Record<FieldName, boolean>>>({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inputs = useRef<Partial<Record<FieldName, Focusable | null>>>({});

  const read = readCreateForm(fields);
  const errorOf = (name: FieldName) => (checked[name] && !read.ok ? (read.errors[name] ?? null) : null);
  const set = (name: keyof CreateFields, value: string | boolean) => setFields((f) => ({ ...f, [name]: value }));

  const create = async () => {
    if (busy) return;
    setProblem(null);
    if (!read.ok) {
      setChecked(Object.fromEntries(FIELDS.map((f) => [f.name, true])));
      inputs.current[read.first]?.focus?.();
      return;
    }
    setBusy(true);
    const { store, sync } = director();
    const result = await createEvent({ store, sync, rng: secureRandom, newKey, newSaveId }, fields);
    setBusy(false);
    if (!result.ok) return setProblem(result.message);
    // Linked to the signed-in account once the server has it (lib/device-access.ts autoLink).
    void madeHere(result.id);
    router.replace(result.path);
  };

  return (
    <Card>
      <CardContent className="gap-4 pt-6">
        {FIELDS.map((f) => {
          const error = errorOf(f.name);
          return (
            <View key={f.name} className="gap-1.5">
              <Text className="text-small font-semibold" nativeID={`new-${f.name}-label`}>
                {f.label}
              </Text>
              <Input
                ref={(el: unknown) => {
                  inputs.current[f.name] = el as Focusable | null;
                }}
                value={fields[f.name]}
                onChangeText={(v) => set(f.name, v)}
                onBlur={() => setChecked((c) => ({ ...c, [f.name]: true }))}
                aria-label={f.label}
                aria-labelledby={`new-${f.name}-label`}
                aria-invalid={error ? true : undefined}
                placeholder={f.placeholder}
                keyboardType={f.numeric ? "number-pad" : f.name === "date" || f.name === "startTime" ? "numbers-and-punctuation" : "default"}
                autoCapitalize={f.name === "name" ? "words" : "none"}
                autoCorrect={false}
                maxLength={f.name === "name" ? 80 : 12}
                returnKeyType={f.name === "tables" ? "done" : "next"}
                className={cn(error && "border-destructive")}
              />
              {error ? (
                <Text role="alert" className="text-small font-semibold text-destructive">
                  {asSentence(error)}
                </Text>
              ) : f.hint ? (
                <Text variant="muted">{f.hint}</Text>
              ) : null}
            </View>
          );
        })}

        <Pressable
          role="switch"
          aria-checked={fields.depositToHold}
          onPress={() => set("depositToHold", !fields.depositToHold)}
          className="min-h-11 flex-row items-center justify-between gap-3 rounded-control border border-input bg-card px-3 py-2 active:bg-accent"
        >
          <Text className="flex-1">Deposit needed to hold a spot</Text>
          <View className={cn("rounded-full px-3 py-1", fields.depositToHold ? "bg-primary" : "bg-secondary")}>
            <Text className={cn("text-small font-semibold", fields.depositToHold ? "text-primary-foreground" : "text-muted-foreground")}>
              {fields.depositToHold ? "On" : "Off"}
            </Text>
          </View>
        </Pressable>
        <Text variant="muted">Just a note for you. Runout won&apos;t ask players for a deposit or track who paid, and players don&apos;t see this.</Text>

        {problem ? (
          <Text role="alert" className="text-small font-semibold text-destructive">
            {problem}
          </Text>
        ) : null}
        <Button size="lg" onPress={create} disabled={busy}>
          <Text>{busy ? "Creating the event" : "Create and add players"}</Text>
        </Button>
      </CardContent>
    </Card>
  );
}
