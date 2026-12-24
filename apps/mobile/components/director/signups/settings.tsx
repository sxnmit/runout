// The Sign-ups tab's open switch and spots field. Spots typed but not saved go with the open tap
// (#161, toggle's `typed`), and are saved on their own when the field is done (setSpots).
import type { Typed } from "@runout/domain/money";
import { useState } from "react";
import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import type { ChangeResult, SignupsView } from "@/lib/director/signups";
import { parseSpots } from "@/lib/director/signups";

export function SignupSettingsCard({
  view,
  toggle,
  setSpots,
  onResult,
}: {
  view: SignupsView;
  toggle: (shownOpen: boolean, typed: Typed | null) => Promise<ChangeResult>;
  setSpots: (spots: number) => Promise<ChangeResult>;
  onResult: (result: ChangeResult) => void;
}) {
  const saved = String(view.cap ?? 0);
  // What the director typed, or null to show the saved spots (so the field follows each poll).
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? saved;
  const [toggling, setToggling] = useState(false);
  const [spotsError, setSpotsError] = useState<string | null>(null);

  // Typed and different from what is saved: these go with the open tap.
  const typed: Typed | null = text.trim() === saved ? null : parseSpots(text);

  const commit = async () => {
    if (!typed) {
      setDraft(null);
      return setSpotsError(null);
    }
    // Bad spots stay in the field, so they can be fixed.
    if (!typed.ok) return setSpotsError(`Spots: ${typed.error}`);
    setSpotsError(null);
    setDraft(null);
    const result = await setSpots(typed.value);
    if (!result.ok && result.reason === "spots") setSpotsError(result.message);
    onResult(result);
  };

  const tap = async () => {
    if (toggling || view.locked) return;
    if (typed && !typed.ok) return setSpotsError(`Spots: ${typed.error}`);
    setToggling(true);
    try {
      const result = await toggle(view.open, typed);
      if (result.ok) setDraft(null);
      if (!result.ok && result.reason === "spots") setSpotsError(result.message);
      onResult(result);
    } finally {
      setToggling(false);
    }
  };

  const label = view.locked ?? (view.open ? "Sign-ups are open. Tap to close" : "Sign-ups are closed. Tap to open");

  return (
    <Card>
      <CardHeader>
        <CardTitle>Player sign-up</CardTitle>
        <CardDescription>Players sign up with their name and phone number. Only you see their phone and email.</CardDescription>
      </CardHeader>
      <CardContent className="gap-3">
        <Button
          variant={view.open && !view.locked ? "default" : "outline"}
          disabled={view.locked != null}
          aria-pressed={view.open}
          aria-busy={toggling || undefined}
          onPress={() => void tap()}
        >
          <Text>{label}</Text>
        </Button>
        <View className="gap-1.5">
          <Text variant="label" nativeID="signup-spots-label">
            Spots (0 for no limit)
          </Text>
          <Input
            value={text}
            onChangeText={setDraft}
            onBlur={() => void commit()}
            onSubmitEditing={() => void commit()}
            keyboardType="number-pad"
            returnKeyType="done"
            aria-labelledby="signup-spots-label"
            aria-invalid={spotsError != null}
          />
          {spotsError ? (
            <Text variant="muted" className="text-destructive" role="alert">
              {spotsError}
            </Text>
          ) : null}
        </View>
        <Text variant="muted">
          {view.spotsLeft == null ? "No limit on spots." : view.spotsLeft === 1 ? "1 spot left." : `${view.spotsLeft} spots left.`}
        </Text>
      </CardContent>
    </Card>
  );
}
