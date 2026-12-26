// One sign-up in Me > My sign-ups: the event, where the player stands, when that was checked,
// and what can be done (cancel, open the event, clear the row).
import { useRouter } from "expo-router";
import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { canCancel, canClear, cancelLabel, checkedWords, dateWords, sectionOf, wordsFor, type Row, type Tone } from "@/lib/my-signups";
import { cn } from "@/lib/utils";

const TONE: Record<Tone, string> = {
  good: "text-status-ok",
  wait: "text-status-caution",
  muted: "text-muted-foreground",
  bad: "text-status-danger",
};

export type SignupRowProps = {
  row: Row;
  checking: boolean;
  /** The last check got no answer. */
  failed: boolean;
  onCancel: (row: Row) => void;
  onClear: (row: Row) => void;
};

export function SignupRow({ row, checking, failed, onCancel, onClear }: SignupRowProps) {
  const router = useRouter();
  const status = row.seen?.status ?? null;
  const words = wordsFor(status);
  const date = dateWords(row.seen?.date ?? null);
  const checked = checkedWords(row.seen?.checkedAt ?? null);
  const name = row.seen?.eventName ?? "Event";
  const note = checking ? "Checking now" : failed ? `Couldn't check just now.${checked ? ` ${checked}.` : ""}` : checked;
  const upcoming = sectionOf(status) === "upcoming";

  return (
    <Card>
      <CardHeader>
        <View className="flex-row items-start justify-between gap-3">
          <CardTitle className="flex-1">{name}</CardTitle>
          <Text className={cn("font-semibold text-small", TONE[words.tone])}>{words.label}</Text>
        </View>
        {date && <CardDescription>{date}</CardDescription>}
      </CardHeader>
      <CardContent className="gap-1">
        <Text variant="small">{words.detail}</Text>
        <Text variant="caption">Signed up as {row.playerName}</Text>
        {note && (
          <Text variant="caption" className={failed && !checking ? "text-status-caution" : undefined}>
            {note}
          </Text>
        )}
      </CardContent>
      {(canCancel(status) || canClear(status) || upcoming) && (
        <CardFooter className="flex-wrap">
          {upcoming && (
            <Button variant="secondary" size="sm" onPress={() => router.push(`/event/${encodeURIComponent(row.eventId)}`)}>
              <Text>Open event</Text>
            </Button>
          )}
          {canCancel(status) && row.code && (
            <Button variant="outline" size="sm" onPress={() => onCancel(row)}>
              <Text>{cancelLabel(status)}</Text>
            </Button>
          )}
          {canClear(status) && (
            <Button variant="ghost" size="sm" onPress={() => onClear(row)} accessibilityLabel={`Clear ${name} from this list`}>
              <Text>Clear</Text>
            </Button>
          )}
        </CardFooter>
      )}
    </Card>
  );
}
