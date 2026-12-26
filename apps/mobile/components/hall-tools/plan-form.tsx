// The form for a membership plan on the phone: name, price in dollars, how often it renews (fixed
// once made) and the percent off event entries. The draft and body are @runout/api/plan-form,
// shared with the web; the screen's controller checks the draft and the server checks again.
import { useState } from "react";
import { View } from "react-native";
import { INTERVALS, MAX_PLAN_NAME, type Interval } from "@runout/domain/membership";
import type { PlanDraft } from "@runout/api/plan-form";
import { Field } from "@/components/account/parts";
import { Choices } from "@/components/hall-tools/parts";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import type { Problem } from "@/lib/hall-tools/common";

const EVERY: Record<Interval, string> = { month: "Every month", year: "Every year" };

export function PlanForm({
  start,
  editing,
  busy,
  problem,
  onSave,
  onCancel,
}: {
  start: PlanDraft;
  /** Editing a plan: its renewal can't change. */
  editing: boolean;
  busy: boolean;
  problem: Problem | null;
  /** Answers true when it saved (a new plan's form then empties). */
  onSave: (d: PlanDraft) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const [d, setD] = useState(start);
  const at = (field: string) => (problem?.field === field ? problem.message : null);
  return (
    <View className="gap-4">
      <Field label="Plan name" value={d.name} maxLength={MAX_PLAN_NAME} onChangeText={(name) => setD({ ...d, name })} problem={at("name")} />
      <Field
        label="Price in dollars"
        value={d.price}
        keyboardType="decimal-pad"
        onChangeText={(price) => setD({ ...d, price })}
        problem={at("priceCents")}
        hint={editing ? "A new price applies to new members only." : undefined}
      />
      <Choices label="Renews" options={INTERVALS} value={d.interval} wordsOf={(i) => EVERY[i]} disabled={editing || busy} onChange={(interval) => setD({ ...d, interval })} />
      {at("interval") ? (
        <Text className="text-small text-destructive" role="alert">
          {at("interval")}
        </Text>
      ) : null}
      <Field
        label="Percent off event entries for members"
        value={d.discount}
        keyboardType="number-pad"
        onChangeText={(discount) => setD({ ...d, discount })}
        problem={at("eventDiscountPct")}
        hint="0 for none. Members see their price on sign-up pages for events at this venue."
      />
      <View className="flex-row flex-wrap gap-2">
        <Button
          disabled={busy}
          onPress={async () => {
            if ((await onSave(d)) && !editing) setD(start);
          }}
        >
          <Text>{busy ? "Saving" : editing ? "Save plan" : "Add plan"}</Text>
        </Button>
        {onCancel ? (
          <Button variant="outline" disabled={busy} onPress={onCancel}>
            <Text>Cancel</Text>
          </Button>
        ) : null}
      </View>
    </View>
  );
}
