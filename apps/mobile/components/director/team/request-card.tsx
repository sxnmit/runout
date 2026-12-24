// DMS8 one team asking to join, on the team event's Sign-ups tab: the web's RequestCard
// (apps/events/components/team-signups.tsx). Roster with each SL and the total, the captain line
// (only the director sees it, only on this tab), a Waiting list tag, the over-cap line, and Add
// team / Decline. Decline asks first ("Yes, decline" / "Keep it"). `onAdd` is null while the event
// is cancelled: a request can still be declined, never added. Buttons are off while its change is
// on its way, so a second tap can't add a team twice.
import { useState } from "react";
import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { TEAM_SIGNUP_WORDS, declineQuestion, type RequestCard as Request } from "@/lib/director/team-signups";

export function Roster({ roster, slTotal }: { roster: { name: string; sl: number }[]; slTotal: number }) {
  return (
    <View className="flex-row flex-wrap gap-2" aria-label={`Players, combined skill level ${slTotal}`}>
      {roster.map((p, i) => (
        <View key={`${i}-${p.name}`} className="flex-row gap-1 rounded-control border border-border px-2 py-1">
          <Text className="text-small">{p.name}</Text>
          <Text className="text-small font-semibold">{p.sl}</Text>
        </View>
      ))}
      <View className="flex-row gap-1 rounded-control bg-secondary px-2 py-1">
        <Text className="text-small">SL</Text>
        <Text className="text-small font-semibold">{slTotal}</Text>
      </View>
    </View>
  );
}

export function RequestCard({ card, busy, onAdd, onDecline }: { card: Request; busy: boolean; onAdd: (() => void) | null; onDecline: () => void }) {
  const [confirming, setConfirming] = useState(false);
  return (
    <Card aria-label={card.teamName}>
      <CardHeader className="flex-row items-start justify-between gap-3">
        <CardTitle className="flex-1">{card.teamName}</CardTitle>
        {card.waitlist ? (
          <View className="rounded-control border border-status-caution px-2 py-0.5">
            <Text className="text-caption font-semibold text-status-caution">{TEAM_SIGNUP_WORDS.waitlist}</Text>
          </View>
        ) : null}
      </CardHeader>
      <CardContent className="gap-3">
        <Roster roster={card.roster} slTotal={card.slTotal} />
        <Text variant="muted">{card.contactLine}</Text>
        {card.overCap ? <Text className="text-small font-semibold text-status-caution">{card.overCap}</Text> : null}
        {confirming ? (
          <View className="gap-2" aria-live="polite">
            <Text className="text-small">{declineQuestion(card.teamName)}</Text>
            <View className="flex-row flex-wrap gap-2">
              <Button
                size="sm"
                variant="destructive"
                disabled={busy}
                onPress={() => {
                  setConfirming(false);
                  onDecline();
                }}
              >
                <Text>{TEAM_SIGNUP_WORDS.yesDecline}</Text>
              </Button>
              <Button size="sm" variant="outline" onPress={() => setConfirming(false)}>
                <Text>{TEAM_SIGNUP_WORDS.keep}</Text>
              </Button>
            </View>
          </View>
        ) : (
          <View className="flex-row flex-wrap gap-2">
            {onAdd ? (
              <Button size="sm" disabled={busy} onPress={onAdd} aria-label={`${TEAM_SIGNUP_WORDS.add}, ${card.teamName}`}>
                <Text>{TEAM_SIGNUP_WORDS.add}</Text>
              </Button>
            ) : null}
            <Button size="sm" variant="outline" disabled={busy} onPress={() => setConfirming(true)} aria-label={`${TEAM_SIGNUP_WORDS.decline}, ${card.teamName}`}>
              <Text className="text-destructive">{TEAM_SIGNUP_WORDS.decline}</Text>
            </Button>
          </View>
        )}
      </CardContent>
    </Card>
  );
}
