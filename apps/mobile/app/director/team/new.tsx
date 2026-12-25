// DMS7 create a team event: the web's "Team event" create (name and date; team size, fees, cap
// and prizes are set on the next screen). createTeam (components/director/team/create-team.ts)
// makes it with the phone's secure random source and a new director key, keeps it on this phone
// unsent, and the team screens it opens send the first save, so it is made online from there
// (or waits as "Saved offline").
// Contract: apps/mobile/tests/dms7-contract.md.
import { newKey, secureRandom } from "@runout/domain/random";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { TEAM_CREATE, createTeam } from "@/components/director/team/create-team";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { director } from "@/lib/director/device";
import { madeHere } from "@/lib/device-access-app";

/** Today as YYYY-MM-DD on this phone's clock, as the web's create starts the date field. */
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export default function NewTeamEvent() {
  const [name, setName] = useState(TEAM_CREATE.defaultName);
  const [date, setDate] = useState(today);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const create = async () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const made = await createTeam({ store: director().store, rng: secureRandom, newKey }, { name, date });
    setBusy(false);
    if (!made.ok) return setProblem(made.message);
    // Linked to the signed-in account once the server has it (lib/device-access.ts autoLink).
    void madeHere(made.id);
    router.replace(made.path);
  };

  return (
    <Screen className="pt-4">
      <Text variant="h1">{TEAM_CREATE.kindLabel}</Text>
      <View className="gap-1.5">
        <Text variant="label" nativeID="team-new-name">
          {TEAM_CREATE.nameLabel}
        </Text>
        <Input value={name} onChangeText={setName} autoComplete="off" autoCapitalize="words" aria-labelledby="team-new-name" />
      </View>
      <View className="gap-1.5">
        <Text variant="label" nativeID="team-new-date">
          {TEAM_CREATE.dateLabel}
        </Text>
        <Input value={date} onChangeText={setDate} placeholder="YYYY-MM-DD" autoComplete="off" autoCorrect={false} keyboardType="numbers-and-punctuation" aria-labelledby="team-new-date" />
      </View>
      <Text variant="muted">{TEAM_CREATE.note}</Text>
      {problem ? (
        <Text role="alert" className="text-small font-semibold text-status-caution">
          {problem}
        </Text>
      ) : null}
      <Button disabled={busy} onPress={() => void create()}>
        <Text>{TEAM_CREATE.button}</Text>
      </Button>
    </Screen>
  );
}
