// Small pieces the account screens share: a labelled field with its problem under it, a
// tick box, a status line and a link row. Built from the kit (components/ui) and
// its dark tokens only. The tick box follows React Native Reusables' Checkbox (role
// checkbox, 44 px target, Check icon), drawn on a Pressable because @rn-primitives/checkbox
// isn't in the lockfile. Back is the root stack's shared header (components/stack-header.tsx).
import { router } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { Check, ChevronRight } from "lucide-react-native";
import { Platform, Pressable, View, type TextInputProps } from "react-native";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

type FieldProps = Omit<TextInputProps, "value" | "onChangeText"> & {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  problem?: string | null;
  hint?: string;
};

/** A labelled text box. The problem, when there is one, sits right under it and is read out. */
export function Field({ label, value, onChangeText, problem, hint, ...input }: FieldProps) {
  return (
    <View className="gap-2">
      <Text variant="label" nativeID={`${label}-label`}>
        {label}
      </Text>
      <Input
        value={value}
        onChangeText={onChangeText}
        aria-labelledby={`${label}-label`}
        aria-invalid={problem ? true : undefined}
        className={cn(problem && "border-destructive")}
        {...input}
      />
      {hint && !problem ? <Text variant="caption">{hint}</Text> : null}
      {problem ? (
        <Text className="text-small text-destructive" role="alert">
          {problem}
        </Text>
      ) : null}
    </View>
  );
}

/** A tick box with its words. Never ticked unless the person ticks it. */
export function CheckRow({
  checked,
  onChange,
  children,
  problem,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  children: React.ReactNode;
  problem?: string | null;
  disabled?: boolean;
}) {
  return (
    <View className="gap-1">
      <Pressable
        role="checkbox"
        aria-checked={checked}
        aria-disabled={disabled || undefined}
        disabled={disabled}
        onPress={() => onChange(!checked)}
        className={cn("min-h-11 flex-row items-center gap-3 py-1", disabled && "opacity-50")}
        hitSlop={4}
      >
        <View
          className={cn(
            "h-6 w-6 items-center justify-center rounded-control border",
            checked ? "border-primary bg-primary" : problem ? "border-destructive bg-card" : "border-input bg-card",
          )}
        >
          {checked ? <Icon as={Check} size={16} className="text-primary-foreground" /> : null}
        </View>
        <View className="flex-1">{children}</View>
      </Pressable>
      {problem ? (
        <Text className="text-small text-destructive" role="alert">
          {problem}
        </Text>
      ) : null}
    </View>
  );
}

/** One line of news about the last step: a polite status, or an alert when it went wrong. */
export function StatusLine({ step }: { step: { ok: boolean; message: string } | null }) {
  if (!step) return null;
  return (
    <Text
      role={step.ok ? "status" : "alert"}
      aria-live="polite"
      className={cn("text-small", step.ok ? "text-foreground" : "text-destructive")}
    >
      {step.message}
    </Text>
  );
}

/** A row that opens another screen. */
export function LinkRow({ label, href, detail }: { label: string; href: string; detail?: string | null }) {
  return (
    <Pressable
      role="link"
      onPress={() => router.push(href as never)}
      className="min-h-12 flex-row items-center gap-3 border-t border-border px-4 py-3 active:bg-accent"
    >
      <View className="flex-1 gap-0.5">
        <Text className="font-semibold">{label}</Text>
        {detail ? <Text variant="muted">{detail}</Text> : null}
      </View>
      <Icon as={ChevronRight} size={18} className="text-muted-foreground" />
    </Pressable>
  );
}

/** A Runout web page (privacy, terms) in the in-app browser; a new tab on the web build. */
export async function openPage(url: string): Promise<void> {
  if (Platform.OS === "web") {
    globalThis.open?.(url, "_blank", "noopener");
    return;
  }
  await WebBrowser.openBrowserAsync(url);
}
