// Follow one player: pinned above the tabs, it says where they are now ("On table 3 vs Sam,
// now"), and lists their results. The choice stays on this phone (./follow-store). Picking
// starts from the star at the right of the event's title (FollowStar); the screen holds
// whether the picker is open, so the star and this card share it.
import { calledTo, followCard, followChoices, followState, type FollowState } from "@runout/domain/follow";
import type { PublicTournament } from "@runout/domain/engine";
import { useEffect, useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import { Star } from "lucide-react-native";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { deviceStore } from "@/lib/device-store";
import { cn } from "@/lib/utils";
import { followStore } from "./follow-store";
import { followResults, resultText } from "./model";
import { Lives, Row } from "./parts";

/** Results listed under the card; older ones are in the standings. */
const RESULTS_SHOWN = 5;

/** The 44 px star beside the event's title that opens the player picker. */
export function FollowStar({ onPress }: { onPress: () => void }) {
  return (
    <Button variant="ghost" size="icon" className="-mr-2" onPress={onPress} accessibilityLabel="Follow a player">
      <Icon as={Star} size={22} className="text-foreground" />
    </Button>
  );
}

export function FollowPlayer({ t, picking, setPicking }: { t: PublicTournament; picking: boolean; setPicking: (open: boolean) => void }) {
  const store = useMemo(() => followStore(deviceStore()), []);
  // undefined while the saved choice is read.
  const [followed, setFollowed] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    let live = true;
    void store.get(t.id).then((id) => {
      if (live) setFollowed((current) => (current === undefined ? id : current));
    });
    return () => {
      live = false;
    };
  }, [store, t.id]);

  // "You're up" when this copy calls the player to a table the last one didn't. Never on the
  // first copy seen, or right after picking, as on the web (worked out while rendering, as
  // apps/events components/follow.tsx does).
  const state = followed ? followState(t, followed) : null;
  const key = followed && state ? `${followed}|${JSON.stringify(state)}` : "";
  const [seen, setSeen] = useState<{ key: string; id: string | null; state: FollowState | null }>({ key: "", id: null, state: null });
  const [called, setCalled] = useState<string | null>(null);
  if (seen.key !== key) {
    const table = state ? calledTo(seen.id === followed ? seen.state : null, state) : null;
    setSeen({ key, id: followed ?? null, state });
    if (table != null && state?.kind === "playing") setCalled(state.matchId);
    else if (called && !(state?.kind === "playing" && state.matchId === called)) setCalled(null);
  }

  const pick = (id: string | null) => {
    setFollowed(id);
    setCalled(null);
    setPicking(false);
    void store.set(t.id, id);
  };

  if (followed === undefined || t.players.length === 0) return null;
  if (picking) return <Picker t={t} onPick={pick} onCancel={() => setPicking(false)} />;
  // Not following anyone: the star beside the title is the way in, so nothing shows here.
  if (!followed) return null;

  const card = followCard(t, followed);
  const isCalled = state?.kind === "playing" && called === state.matchId;
  const results = followResults(t, followed).slice(0, RESULTS_SHOWN);
  return (
    <Card className={cn(isCalled && "border-2 border-primary")} accessibilityLabel={`Following ${card.name || "a player"}`}>
      <CardHeader className="flex-row items-center justify-between">
        <Text variant="label" className={isCalled ? "text-primary" : "text-muted-foreground"}>
          {isCalled ? "You're up" : "Following"}
        </Text>
        <View className="flex-row gap-1">
          <Button variant="ghost" size="sm" onPress={() => setPicking(true)}>
            <Text>Change</Text>
          </Button>
          <Button variant="ghost" size="sm" onPress={() => pick(null)}>
            <Text>Stop</Text>
          </Button>
        </View>
      </CardHeader>
      <CardContent className="gap-1">
        {card.name ? <Text variant="h2">{card.name}</Text> : null}
        <Text className="font-semibold" accessibilityLiveRegion="polite">
          {card.text}
        </Text>
        {card.lives && <Text variant="muted">{card.lives}</Text>}
        {results.length > 0 && (
          <View className="pt-2">
            {results.map((r, i) => (
              <Row key={`${r.round}-${i}`} last={i === results.length - 1}>
                <Text className={cn("text-small", !r.won && "text-muted-foreground")}>{resultText(r)}</Text>
              </Row>
            ))}
          </View>
        )}
      </CardContent>
    </Card>
  );
}

function Picker({ t, onPick, onCancel }: { t: PublicTournament; onPick: (id: string) => void; onCancel: () => void }) {
  const [query, setQuery] = useState("");
  const choices = followChoices(t, query);
  return (
    <Card accessibilityLabel="Follow a player">
      <CardHeader className="flex-row items-center justify-between">
        <Text variant="label" className="text-muted-foreground">
          Follow a player
        </Text>
        <Button variant="ghost" size="sm" onPress={onCancel}>
          <Text>Cancel</Text>
        </Button>
      </CardHeader>
      <CardContent className="gap-2">
        <Input
          accessibilityLabel="Find a player"
          placeholder="Find a player"
          autoCapitalize="none"
          autoCorrect={false}
          autoFocus
          value={query}
          onChangeText={setQuery}
        />
        {choices.map((c, i) => (
          <Pressable key={c.id} onPress={() => onPick(c.id)} accessibilityRole="button" accessibilityLabel={`Follow ${c.name}`}>
            <Row last={i === choices.length - 1}>
              <View className="shrink gap-0.5">
                <Text className="font-semibold">{c.name}</Text>
                <Text variant="muted">{c.text}</Text>
              </View>
              {c.lives > 0 && <Lives lives={c.lives} />}
            </Row>
          </Pressable>
        ))}
        {choices.length === 0 && <Text variant="muted">No player matches &ldquo;{query.trim()}&rdquo;</Text>}
      </CardContent>
    </Card>
  );
}
