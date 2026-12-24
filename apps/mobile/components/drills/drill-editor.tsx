// Writing or editing one of the player's own drills (X2). The form is checked with the
// server's own rules before it is sent, and the server's answer is shown under its box.
import { useState } from "react";
import { View } from "react-native";
import type { DrillReply } from "@runout/api/contract";
import { LEVELS, SCORE_KINDS, type DrillFields } from "@runout/domain/drills";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { Choices, Field, FieldError, practice } from "./parts";
import { KIND_NAMES, LEVEL_NAMES, LIMITS, SKILLS, SKILL_NAMES, drillBody, drillForm, emptyDrillForm, type DrillForm, type Errors } from "./logic";

const SKILL_OPTIONS = SKILLS.map((s) => ({ value: s, label: SKILL_NAMES[s] }));
const LEVEL_OPTIONS = LEVELS.map((l) => ({ value: l, label: LEVEL_NAMES[l] }));
const KIND_OPTIONS = SCORE_KINDS.map((k) => ({ value: k, label: KIND_NAMES[k] }));

/** `drill` and `id`: edit that drill. Neither: write a new one. */
export function DrillEditor({ drill, id, onSaved, onCancel }: { drill?: DrillFields; id?: string; onSaved: (d: DrillReply) => void; onCancel: () => void }) {
  const [form, setForm] = useState<DrillForm>(() => (drill ? drillForm(drill) : emptyDrillForm()));
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const set = (change: Partial<DrillForm>) => setForm((f) => ({ ...f, ...change }));

  const save = async () => {
    const ready = drillBody(form);
    if (!ready.ok) return setErrors(ready.errors);
    setErrors({});
    setSaving(true);
    const r = id ? await practice.editDrill(id, ready.body) : await practice.createDrill(ready.body);
    setSaving(false);
    if (r.ok) return onSaved(r.data);
    setErrors({ [r.field ?? ""]: r.message });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{id ? "Edit drill" : "New drill"}</CardTitle>
      </CardHeader>
      <CardContent className="gap-4">
        <Field label="Name" value={form.name} onChangeText={(name) => set({ name })} maxLength={LIMITS.nameChars} error={errors.name} />
        <Field
          label="Set-up"
          hint="Where the balls go and what to do."
          value={form.setup}
          onChangeText={(setup) => set({ setup })}
          multiline
          className="min-h-24"
          maxLength={LIMITS.setupChars}
          error={errors.setup}
        />
        <Field label="Goal (optional)" hint="What counts as a success." value={form.goal} onChangeText={(goal) => set({ goal })} multiline maxLength={LIMITS.goalChars} error={errors.goal} />
        <Choices label="Skill" options={SKILL_OPTIONS} value={form.skill} onChange={(skill) => set({ skill })} error={errors.skill} />
        <Choices label="Level" options={LEVEL_OPTIONS} value={form.level} onChange={(level) => set({ level })} error={errors.level} />
        <Choices label="Scoring" options={KIND_OPTIONS} value={form.scoreKind} onChange={(scoreKind) => set({ scoreKind })} error={errors.scoreKind} />
        {form.scoreKind !== "time" ? (
          <Field
            label={form.scoreKind === "count" ? "Tries" : "Most points"}
            value={form.outOf}
            onChangeText={(outOf) => set({ outOf })}
            keyboardType="number-pad"
            inputMode="numeric"
            error={errors.outOf}
          />
        ) : null}
        {errors[""] ? <FieldError message={errors[""]} /> : null}
        <View className="flex-row flex-wrap gap-2">
          <Button onPress={() => void save()} disabled={saving}>
            <Text>{saving ? "Saving" : id ? "Save changes" : "Save drill"}</Text>
          </Button>
          <Button variant="outline" onPress={onCancel}>
            <Text>Cancel</Text>
          </Button>
        </View>
      </CardContent>
    </Card>
  );
}
