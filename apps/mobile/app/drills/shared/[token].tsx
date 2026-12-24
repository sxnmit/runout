// /drills/shared/<token>: a drill someone shared by link (X2). Anyone can read it, with no
// sign-in and nothing about who shared it; a signed-in player can save their own copy.
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { Notice, Pill, SignInCard, practice, useLoad } from "@/components/drills/parts";
import { LEVEL_NAMES, SKILL_NAMES, drillScreen, scoringLabel, shareTokenFrom } from "@/components/drills/logic";
import { useSession } from "@/lib/use-session";

export default function SharedDrillScreen() {
  const { token: raw } = useLocalSearchParams<{ token: string }>();
  const token = shareTokenFrom(String(raw ?? ""));
  const router = useRouter();
  const session = useSession();
  const read = useCallback(() => practice.shared(token ?? ""), [token]);
  const { loaded } = useLoad(token ? read : null);
  const [note, setNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (!token || loaded.state === "error")
    return (
      <Screen>
        <Text variant="h1">Shared drill</Text>
        <Notice tone="danger">{token && loaded.state === "error" ? loaded.message : "This link doesn't open a drill. Check it was copied whole."}</Notice>
        <Button variant="outline" onPress={() => router.replace("/drills")}>
          <Text>Go to drills</Text>
        </Button>
      </Screen>
    );
  if (loaded.state === "loading")
    return (
      <Screen>
        <Text variant="muted">Opening the drill</Text>
      </Screen>
    );

  const d = loaded.data;
  const copy = async () => {
    setSaving(true);
    const r = await practice.copyShared(token);
    setSaving(false);
    if (r.ok) router.replace(drillScreen(r.data.id));
    else setNote(r.message);
  };
  return (
    <Screen>
      <View className="gap-2">
        <Pill tone="quiet">Shared with you</Pill>
        <Text variant="h1">{d.name}</Text>
        <Text variant="muted">
          {SKILL_NAMES[d.skill]} · {LEVEL_NAMES[d.level]} · {scoringLabel(d)}
        </Text>
      </View>
      <Card>
        <CardHeader>
          <CardTitle>Set-up</CardTitle>
        </CardHeader>
        <CardContent className="gap-4">
          <Text>{d.setup}</Text>
          {d.goal ? (
            <View className="gap-1">
              <Text variant="label">Goal</Text>
              <Text>{d.goal}</Text>
            </View>
          ) : null}
        </CardContent>
      </Card>
      {note ? <Notice tone="danger">{note}</Notice> : null}
      {session.status === "in" ? (
        <Button onPress={() => void copy()} disabled={saving}>
          <Text>{saving ? "Saving" : "Save a copy to my drills"}</Text>
        </Button>
      ) : (
        <SignInCard what="save a copy and log your scores" />
      )}
      <Text variant="caption">Your copy is yours: it doesn't change when the original does.</Text>
    </Screen>
  );
}
