// A division's playoff bracket: one column per round, left to right, scrolled sideways on a
// narrow phone. Winners in ink, losers muted, byes and rounds still to come marked, this
// phone's team outlined, and the champion on top once there is one. The layout is worked out
// in bracket-layout.ts (Node-tested); this only draws it.

import { Trophy } from "lucide-react-native";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { bracketHeadline, needsSwipe, type BracketDivision, type BracketMatch, type BracketSide } from "./bracket-layout.ts";

/** A round's column width: two team names and their games fit on the narrowest phones. */
const COLUMN = "w-52";

function SideRow({ s, bye }: { s: BracketSide; bye?: boolean }) {
  const quiet = s.lost || !s.id;
  return (
    <View className="min-h-9 flex-row items-center gap-2 px-3 py-1.5">
      <Text
        numberOfLines={1}
        className={cn("flex-1 text-small", s.won ? "font-semibold text-foreground" : quiet ? "text-muted-foreground" : "text-foreground", !s.id && !bye && "italic")}
      >
        {s.name}
      </Text>
      {s.mine ? <View className="size-2 rounded-full bg-primary" aria-hidden /> : null}
      {s.games ? <Text className={cn("w-6 text-right text-small", s.won ? "font-semibold text-foreground" : "text-muted-foreground")}>{s.games}</Text> : null}
    </View>
  );
}

function MatchBox({ m }: { m: BracketMatch }) {
  return (
    <View accessible aria-label={m.label} className="gap-1">
      <View className={cn("overflow-hidden rounded-control border bg-card", m.mine ? "border-2 border-primary" : "border-border", m.state === "later" && "border-dashed")}>
        <SideRow s={m.home} />
        <View className="h-px bg-border" />
        <SideRow s={m.away} bye={m.state === "bye"} />
      </View>
      {m.note || m.mine ? (
        <View className="flex-row items-center justify-between gap-2 px-1">
          <Text variant="caption" numberOfLines={1} className="flex-1">
            {m.note}
          </Text>
          {m.mine ? <Text className="text-caption font-semibold text-primary">Your team</Text> : null}
        </View>
      ) : null}
    </View>
  );
}

function Champion({ name, mine }: { name: string; mine: boolean }) {
  return (
    <View accessible aria-label={`Champion: ${name}${mine ? ", your team" : ""}`} className="flex-row items-center gap-3 rounded-box bg-primary px-4 py-3">
      <Icon as={Trophy} size={22} className="text-primary-foreground" />
      <View className="flex-1">
        <Text className="text-caption font-semibold text-primary-foreground">{mine ? "Champion · your team" : "Champion"}</Text>
        <Text numberOfLines={2} className="text-subhead font-bold text-primary-foreground">
          {name}
        </Text>
      </View>
    </View>
  );
}

export function Bracket({ division, finished }: { division: BracketDivision; finished: boolean }) {
  const headline = bracketHeadline(division, finished);
  // The swipe hint and scroll bar show only when the rounds run past the screen.
  const [view, setView] = useState(0);
  const [content, setContent] = useState(0);
  const swipe = needsSwipe(content, view);
  return (
    <View className="gap-3">
      {division.champion ? <Champion name={division.champion.name} mine={division.champion.mine} /> : headline ? <Text variant="muted">{headline}</Text> : null}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={swipe}
        onLayout={(e) => setView(e.nativeEvent.layout.width)}
        onContentSizeChange={(w) => setContent(w)}
        aria-label={`Playoff bracket, ${division.name}`} contentContainerClassName="gap-3 pb-2">
        {division.rounds.map((r) => (
          <View key={r.key} className={cn(COLUMN, "gap-2")}>
            <View className="gap-0.5">
              <Text variant="label" role="heading" aria-level={3}>
                {r.title}
              </Text>
              <Text variant="caption">{r.later ? "Still to come" : r.day}</Text>
            </View>
            <View className="flex-1 justify-around gap-4">
              {r.matches.map((m) => (
                <MatchBox key={m.key} m={m} />
              ))}
            </View>
          </View>
        ))}
      </ScrollView>
      {swipe ? <Text variant="caption">Swipe sideways to see every round.</Text> : null}
    </View>
  );
}
