// DMS7 fields for the team Money and Settings tabs, as the web's NumberField and TextField: what
// was typed is checked on leaving the field (Return or blur), through the view's change function
// (prizeChange, numberChange, textChange in team-view.ts), so this file works out no rule. A typo
// or a refused save shows its reason under the field and nothing saves.
// Contract: apps/mobile/tests/dms7-contract.md.
import { useRef, useState } from "react";
import { View } from "react-native";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import type { FieldChange, TeamStep } from "./team-view";

/** Hands a step to the open event's apply; answers the refusal's words, or null when it saved. */
export type TeamApply = (step: TeamStep) => Promise<string | null>;

type Props = {
  /** For nativeID: unique on the screen. */
  id: string;
  label: string;
  /** The saved value as text. */
  value: string;
  change: (text: string) => FieldChange;
  apply: TeamApply;
  /** money: a keyboard that can type a typo's "." so the reason shows; count: digits only. */
  keyboard?: "money" | "count" | "text";
  placeholder?: string;
  multiline?: boolean;
  /** What is wrong with the saved value (an old team event's impossible date), shown under the field while nothing typed has a reason of its own. */
  savedProblem?: string | null;
};

export function ChangeField({ id, label, value, change, apply, keyboard = "text", placeholder, multiline, savedProblem }: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // What was typed and not yet committed. Taken before a save, so Return and the blur that
  // follows it commit once.
  const typed = useRef<string | null>(null);
  const labelId = `team-field-${id}`;

  const commit = async () => {
    const text = typed.current;
    if (text === null) return;
    typed.current = null;
    const c = change(text);
    if (c.kind === "error") {
      typed.current = text;
      return setError(c.error);
    }
    if (c.kind === "save") {
      const refused = await apply(c.step);
      if (refused) {
        typed.current = text;
        return setError(refused);
      }
    }
    setError(null);
    setDraft(null);
  };

  return (
    <View className="gap-1.5">
      <Text variant="label" nativeID={labelId}>
        {label}
      </Text>
      <Input
        value={draft ?? value}
        onChangeText={(text) => {
          typed.current = text;
          setDraft(text);
          // Once a reason shows, it follows the typing, so it goes as soon as the value is fixed.
          if (error) {
            const c = change(text);
            setError(c.kind === "error" ? c.error : null);
          }
        }}
        onBlur={() => void commit()}
        onSubmitEditing={() => void commit()}
        keyboardType={keyboard === "money" ? "numbers-and-punctuation" : keyboard === "count" ? "number-pad" : "default"}
        returnKeyType="done"
        autoComplete="off"
        placeholder={placeholder}
        multiline={multiline}
        submitBehavior={multiline ? "blurAndSubmit" : undefined}
        selectTextOnFocus={keyboard !== "text"}
        aria-labelledby={labelId}
      />
      {error ? (
        <Text role="alert" className="text-small font-semibold text-destructive">
          {error}
        </Text>
      ) : savedProblem && draft === null ? (
        <Text className="text-small font-semibold text-destructive">{savedProblem}</Text>
      ) : null}
    </View>
  );
}
