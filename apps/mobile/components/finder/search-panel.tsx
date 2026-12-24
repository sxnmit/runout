// Where to look, for the Events tab and the hall finder: a city, or near me within a distance.
// The location is read only on a tap of "Near me" (lib/location.ts) and used for that search only.
import { ChevronDown, ChevronUp, LocateFixed, Search as SearchIcon } from "lucide-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { RADIUS_CHOICES, type Search } from "./data.ts";
import { locate } from "@/lib/location";
import { nearMeProblem } from "./location.ts";

/**
 * A row of choices, one picked (role radiogroup), each a 44 px target. The picked one is a raised
 * pill in ink with a small yellow dot, like the web nav pill, so Search stays the one yellow.
 */
export function Choices<T extends string | number>({
  label,
  options,
  value,
  onChange,
  disabled,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <View role="radiogroup" aria-label={label} className="flex-row flex-wrap gap-2">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={String(o.value)}
            role="radio"
            aria-checked={on}
            aria-disabled={disabled}
            disabled={disabled}
            onPress={() => onChange(o.value)}
            className={cn(
              "min-h-11 flex-row items-center justify-center gap-2 rounded-full border px-4",
              on ? "border-transparent bg-raised" : "border-transparent bg-transparent",
              disabled && "opacity-50",
            )}
          >
            {on ? <View aria-hidden className="h-1.5 w-1.5 rounded-full bg-primary" /> : null}
            <Text className={cn("text-small font-semibold", on ? "text-foreground" : "text-muted-foreground")} style={{ fontVariant: ["tabular-nums"] }}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * Where to look. Under the city row, Near me sits beside one summary pill ("Within 25 km · 30
 * days") that opens the distance choices and any the screen adds (`children`, like the Events
 * tab's days), so results start near the top (review 3). The privacy line stays in view.
 */
export function SearchPanel({
  busy,
  onSearch,
  onProblem,
  initialCity = "",
  summary,
  children,
}: {
  busy: boolean;
  onSearch: (s: Search) => void;
  onProblem: (message: string) => void;
  initialCity?: string;
  /** What the screen's own choices are set to, added to the pill ("30 days"). */
  summary?: string;
  /** The screen's own choices, shown with the distance when the pill is open. */
  children?: React.ReactNode;
}) {
  const [city, setCity] = useState(initialCity);
  const [radiusKm, setRadiusKm] = useState<number>(25);
  const [finding, setFinding] = useState(false);
  const [open, setOpen] = useState(false);

  const byCity = () => {
    if (!city.trim()) return onProblem("Type a city, or tap Near me.");
    onSearch({ kind: "city", city });
  };
  const nearMe = async () => {
    setFinding(true);
    const found = await locate();
    setFinding(false);
    if (!found.ok) return onProblem(nearMeProblem(found));
    onSearch({ kind: "near", latitude: found.latitude, longitude: found.longitude, radiusKm });
  };

  const pill = [`Within ${radiusKm} km`, summary].filter(Boolean).join(" · ");

  return (
    <View className="gap-3" role="form" aria-label="Where to look">
      <View className="flex-row items-center gap-2">
        <Input
          className="w-auto flex-1"
          accessibilityLabel="City"
          placeholder="City"
          autoComplete="postal-address-locality"
          textContentType="addressCity"
          returnKeyType="search"
          value={city}
          onChangeText={setCity}
          onSubmitEditing={byCity}
        />
        <Button onPress={byCity} disabled={busy} accessibilityLabel="Search by city">
          <Icon as={SearchIcon} size={18} />
          <Text>Search</Text>
        </Button>
      </View>
      <View className="flex-row flex-wrap items-center gap-2">
        <Button variant="outline" onPress={nearMe} disabled={busy || finding}>
          <Icon as={LocateFixed} size={18} />
          <Text>{finding ? "Finding you" : "Near me"}</Text>
        </Button>
        <Pressable
          role="button"
          aria-expanded={open}
          accessibilityLabel={`${pill}. ${open ? "Hide" : "Change"} search options`}
          onPress={() => setOpen((x) => !x)}
          className="min-h-11 shrink flex-row items-center gap-1.5 rounded-full bg-raised px-4 active:bg-card"
        >
          <Text className="shrink text-small font-semibold text-foreground" numberOfLines={1} style={{ fontVariant: ["tabular-nums"] }}>
            {pill}
          </Text>
          <Icon as={open ? ChevronUp : ChevronDown} size={16} className="text-muted-foreground" />
        </Pressable>
      </View>
      {open ? (
        <View className="gap-3">
          <View className="gap-1">
            <Text className="text-caption font-bold uppercase tracking-widest text-muted-foreground">Distance for Near me</Text>
            <Choices
              label="Distance for Near me"
              options={RADIUS_CHOICES.map((km) => ({ value: km, label: `${km} km` }))}
              value={radiusKm}
              onChange={setRadiusKm}
              disabled={busy || finding}
            />
          </View>
          {children}
        </View>
      ) : null}
      <Text variant="caption">Your location is only read when you tap Near me, rounded to about a kilometre, and not saved.</Text>
    </View>
  );
}
