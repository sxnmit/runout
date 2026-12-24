// One pressable row of a list card for the director's "This event" and Results lists (review 3:
// one list card, not a stack of bordered buttons). Built from the kit's parts and colours only.
import { ChevronRight } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

/**
 * One pressable row of a list card: the label (danger text for Delete), a quiet line under it and,
 * at the right, a chevron or the icon `trail` gives (share). Dimmed rows keep their place.
 */
export function ActionRow({
  label,
  detail,
  danger = false,
  last = false,
  disabled = false,
  role = "button",
  trail = ChevronRight,
  onPress,
  ...rest
}: {
  label: string;
  detail?: string | null;
  danger?: boolean;
  last?: boolean;
  disabled?: boolean;
  role?: "button" | "link";
  trail?: typeof ChevronRight;
  onPress?: () => void;
} & Omit<React.ComponentProps<typeof Pressable>, "children" | "role" | "onPress" | "disabled">) {
  return (
    <Pressable
      {...rest}
      role={role}
      accessibilityLabel={label}
      accessibilityHint={detail ?? undefined}
      aria-disabled={disabled}
      disabled={disabled}
      onPress={onPress}
      className={cn("min-h-14 flex-row items-center gap-3 px-4 py-3 active:bg-raised", !last && "border-b border-border", disabled && "opacity-60")}
    >
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className={cn("font-semibold text-body", danger && "text-destructive")}>{label}</Text>
        {detail ? <Text className="text-small text-muted-foreground">{detail}</Text> : null}
      </View>
      <Icon as={trail} size={18} className={danger ? "text-destructive" : "text-muted-foreground"} />
    </Pressable>
  );
}
