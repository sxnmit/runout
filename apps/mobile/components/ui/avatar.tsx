// React Native Reusables' Avatar with only its fallback (initials), drawn as a View: the registry's
// version needs @rn-primitives/avatar, which isn't in the lockfile, and Runout shows no photos.
// v1 look: initials in ink on table felt.
import { View } from "react-native";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

function Avatar({ initials, size = 56, className }: { initials: string; size?: number; className?: string }) {
  return (
    <View aria-hidden className={cn("items-center justify-center rounded-full bg-felt", className)} style={{ width: size, height: size }}>
      <Text className="font-bold text-foreground" style={{ fontSize: Math.round(size * 0.38), lineHeight: Math.round(size * 0.46) }}>
        {initials}
      </Text>
    </View>
  );
}

export { Avatar };
