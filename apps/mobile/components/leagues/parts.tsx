// Small pieces the league screens share, drawn with the kit (components/ui): a notice card, a
// labelled text field with its error, and a two-or-more choice switch (Schedule / Standings).

import { Pressable, View } from "react-native";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

/** A card that says what is happening (loading, an error), with an optional try-again button. */
export function Notice({ title, text, onRetry }: { title: string; text?: string; onRetry?: () => void }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {text ? <CardDescription aria-live="polite">{text}</CardDescription> : null}
      </CardHeader>
      {onRetry ? (
        <CardFooter>
          <Button variant="outline" onPress={onRetry}>
            <Text>Try again</Text>
          </Button>
        </CardFooter>
      ) : null}
    </Card>
  );
}

type FieldProps = Omit<React.ComponentProps<typeof Input>, "onChange"> & { label: string; error?: string | null; hint?: string };

/** A text field with its label above and its error below, read together by a screen reader. */
export function Field({ label, error, hint, ...input }: FieldProps) {
  return (
    <View className="gap-1">
      <Text variant="label">{label}</Text>
      <Input aria-label={label} aria-invalid={!!error} className={cn(error && "border-destructive")} {...input} />
      {error ? (
        <Text className="text-small text-status-danger" aria-live="polite">
          {error}
        </Text>
      ) : hint ? (
        <Text variant="caption">{hint}</Text>
      ) : null}
    </View>
  );
}

/** A row of choices where one is picked, such as Schedule and Standings. */
export function Choice<K extends string>({ options, value, onChange, label }: { options: readonly { key: K; label: string }[]; value: K; onChange(k: K): void; label: string }) {
  return (
    <View role="tablist" aria-label={label} className="flex-row gap-1 rounded-control border border-border bg-card p-1">
      {options.map((o) => {
        const on = o.key === value;
        return (
          <Pressable
            key={o.key}
            role="tab"
            aria-selected={on}
            onPress={() => onChange(o.key)}
            className={cn("min-h-11 flex-1 items-center justify-center rounded-control px-3", on && "bg-primary")}
          >
            <Text className={cn("text-small font-semibold", on ? "text-primary-foreground" : "text-muted-foreground")}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A screen's message after an action: what went wrong, or what just happened. */
export function Said({ text, tone = "info" }: { text: string | null; tone?: "info" | "error" }) {
  if (!text) return null;
  return (
    <Text aria-live="polite" className={cn("text-small", tone === "error" ? "text-status-danger" : "text-muted-foreground")}>
      {text}
    </Text>
  );
}
