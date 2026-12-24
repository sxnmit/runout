// A captain's score entry for one match: each side's games won, checked by the season's rule
// (scoreBody) before it is sent. PL8 (tests/pl8-contract.md, line 6).

import { useState } from "react";
import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { Field, Said } from "./parts.tsx";
import type { Fixture } from "./types.ts";
import { scoreBody } from "./view.ts";

type Props = {
  fixture: Fixture;
  gamesPerMatch: number;
  disputed: boolean;
  /** Sends the scores. Answers null when sent, else the message to show. */
  onSubmit(scores: { homeGames: number; awayGames: number }): Promise<string | null>;
};

export function ResultForm({ fixture, gamesPerMatch, disputed, onSubmit }: Props) {
  const [home, setHome] = useState(disputed && fixture.result ? String(fixture.result.homeGames) : "");
  const [away, setAway] = useState(disputed && fixture.result ? String(fixture.result.awayGames) : "");
  const [message, setMessage] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const awayName = fixture.away?.name ?? "Bye";

  const send = async () => {
    const checked = scoreBody(home, away, gamesPerMatch, fixture.stage);
    if (!checked.ok) return setMessage(checked.message);
    setSending(true);
    setMessage(null);
    const why = await onSubmit({ homeGames: checked.homeGames, awayGames: checked.awayGames });
    setSending(false);
    setMessage(why);
  };

  return (
    <View className="gap-3">
      <Text variant="caption">
        {disputed ? "The result was disputed. Enter it again as you both agree it ended. " : ""}
        {`Games won by each side, ${gamesPerMatch} in all.`}
      </Text>
      <View className="flex-row gap-3">
        <View className="flex-1">
          <Field label={fixture.home.name} value={home} onChangeText={setHome} keyboardType="number-pad" inputMode="numeric" maxLength={2} />
        </View>
        <View className="flex-1">
          <Field label={awayName} value={away} onChangeText={setAway} keyboardType="number-pad" inputMode="numeric" maxLength={2} />
        </View>
      </View>
      <Said text={message} tone="error" />
      <Button onPress={send} disabled={sending} aria-busy={sending}>
        <Text>{sending ? "Sending" : disputed ? "Enter the result again" : "Enter the result"}</Text>
      </Button>
    </View>
  );
}
