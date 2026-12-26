// Pieces the hall tools screens share (app/venues/manage/**, app/venue-invite.tsx): the card for
// a read that isn't ready (signed out, not on the staff, offline...), the notice line after a
// step, a row that opens a screen, the ball mark for a venue, and a row of choices (role,
// renewal, member filter). Built from the kit (components/ui) and its dark tokens only, in the
// look of Me > My memberships.
import { router } from "expo-router";
import { ChevronRight } from "lucide-react-native";
import { ActivityIndicator, Pressable, View } from "react-native";
import { Badge } from "@/components/finder/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { ME_ROUTES } from "@/lib/account";
import type { Load, Problem } from "@/lib/hall-tools/common";
import { cn } from "@/lib/utils";

/** Every read state but ready, drawn the same on each hall screen. Nothing of a venue shows in any of them. */
export function NotReady({ load, what, onRetry }: { load: Exclude<Load<unknown>, { kind: "ready" }>; what: string; onRetry: () => void }) {
  switch (load.kind) {
    case "loading":
      return (
        <View className="items-center gap-3 py-8" accessible accessibilityLabel={`Loading ${what}`} role="progressbar">
          <ActivityIndicator className="text-muted-foreground" />
          <Text variant="muted">Loading {what}</Text>
        </View>
      );
    case "signed-out":
      return (
        <Card>
          <CardHeader>
            <CardTitle>Sign in to see {what}</CardTitle>
            <CardDescription>Hall tools belong to your Runout account, so they work on any phone you sign in on.</CardDescription>
          </CardHeader>
          <CardContent>
            <Button className="self-start" onPress={() => router.push(ME_ROUTES.signIn as never)}>
              <Text>Sign in</Text>
            </Button>
          </CardContent>
        </Card>
      );
    case "off":
    case "not-allowed":
      return (
        <Card>
          <CardContent>
            <Text role="alert">{load.message}</Text>
          </CardContent>
        </Card>
      );
    case "offline":
    case "error":
      return (
        <Card className="border-destructive">
          <CardContent className="gap-3">
            <Text role="alert">{load.message}</Text>
            <Button variant="outline" className="self-start" onPress={onRetry}>
              <Text>Try again</Text>
            </Button>
          </CardContent>
        </Card>
      );
  }
}

/** What the last step did, or why it didn't work. Always in the tree, so screen readers hear it. */
export function Notice({ said, problem }: { said: string | null; problem: Problem | null }) {
  const text = problem?.message ?? said;
  return (
    <View aria-live="polite" accessibilityLiveRegion="polite">
      {text ? (
        <Card className={problem ? "border-destructive" : "border-status-ok"}>
          <CardContent>
            <Text role={problem ? "alert" : "status"}>{text}</Text>
          </CardContent>
        </Card>
      ) : null}
    </View>
  );
}

/** The note a reread that failed leaves above what was loaded before. */
export function Stale({ text }: { text: string | null }) {
  return text ? (
    <Text variant="muted" role="status">
      {text}
    </Text>
  ) : null;
}

/** A venue's first letter on a ball: yellow for a room you run, blue for one you work at, grey for a hidden page. */
export function VenueBall({ name, tone }: { name: string; tone: "run" | "work" | "off" }) {
  return (
    <View aria-hidden className={cn("h-11 w-11 items-center justify-center rounded-full", tone === "run" ? "bg-ball-1" : tone === "work" ? "bg-ball-2" : "bg-edge")}>
      <View className="h-6 w-6 items-center justify-center rounded-full bg-ball-face">
        <Text className="font-bold text-caption text-ball-ink">{name.trim().charAt(0).toUpperCase() || "R"}</Text>
      </View>
    </View>
  );
}

/** A row that opens a screen: a mark, a title, a line under it, an optional pill, and a chevron. */
export function OpenRow({ title, detail, pill, mark, onPress, label }: { title: string; detail?: string; pill?: string; mark?: React.ReactNode; onPress: () => void; label?: string }) {
  return (
    <Pressable
      role="button"
      accessibilityLabel={label ?? (detail ? `${title}, ${detail}` : title)}
      onPress={onPress}
      className="min-h-16 flex-row items-center gap-3 rounded-box border border-border bg-card px-4 py-3 active:bg-accent"
    >
      {mark}
      <View className="flex-1 gap-0.5">
        <Text variant="h3" numberOfLines={2}>
          {title}
        </Text>
        {detail ? (
          <Text variant="muted" numberOfLines={2}>
            {detail}
          </Text>
        ) : null}
      </View>
      {pill ? (
        <Badge variant="outline">
          <Text>{pill}</Text>
        </Badge>
      ) : null}
      <Icon as={ChevronRight} size={20} className="text-muted-foreground" />
    </Pressable>
  );
}

/** A row of choices, one picked: a role, a renewal, a member filter. */
export function Choices<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled,
  wordsOf,
}: {
  label: string;
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  disabled?: boolean;
  wordsOf: (v: T) => string;
}) {
  return (
    <View className="gap-2">
      <Text variant="label" nativeID={`${label}-choices`}>
        {label}
      </Text>
      <View className="flex-row flex-wrap gap-2" role="radiogroup" aria-labelledby={`${label}-choices`}>
        {options.map((o) => {
          const on = o === value;
          return (
            <Button
              key={o}
              size="sm"
              variant={on ? "default" : "outline"}
              disabled={disabled}
              role="radio"
              aria-checked={on}
              accessibilityState={{ checked: on, disabled: !!disabled }}
              onPress={() => {
                if (!on) onChange(o);
              }}
            >
              <Text>{wordsOf(o)}</Text>
            </Button>
          );
        })}
      </View>
    </View>
  );
}

/** A section heading with a line under it. */
export function Section({ title, detail, children }: { title: string; detail?: string; children: React.ReactNode }) {
  return (
    <View className="gap-3">
      <View className="gap-1">
        <Text variant="h2">{title}</Text>
        {detail ? <Text variant="muted">{detail}</Text> : null}
      </View>
      {children}
    </View>
  );
}
