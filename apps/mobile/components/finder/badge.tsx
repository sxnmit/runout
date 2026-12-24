// From React Native Reusables (MIT, github.com/founded-labs/react-native-reusables, registry/nativewind/components/ui/badge,
// Dec 22, 2026), changed only to fit the design kit: kit type sizes, kit status colours for ok and caution, no dark: or
// stock colours. Kept with the finder until another screen needs it (then it moves to components/ui).
import { cva, type VariantProps } from "class-variance-authority";
import { View } from "react-native";
import { TextClassContext } from "@/components/ui/text";
import { cn } from "@/lib/utils";

const badgeVariants = cva("shrink-0 flex-row items-center justify-center gap-1 self-start overflow-hidden rounded-full border px-2 py-0.5", {
  variants: {
    variant: {
      default: "border-transparent bg-primary",
      secondary: "border-transparent bg-secondary",
      outline: "border-border",
      ok: "border-status-ok",
      caution: "border-status-caution",
    },
  },
  defaultVariants: { variant: "default" },
});

const badgeTextVariants = cva("text-caption font-semibold", {
  variants: {
    variant: {
      default: "text-primary-foreground",
      secondary: "text-secondary-foreground",
      outline: "text-muted-foreground",
      ok: "text-status-ok",
      caution: "text-status-caution",
    },
  },
  defaultVariants: { variant: "default" },
});

type BadgeProps = React.ComponentProps<typeof View> & VariantProps<typeof badgeVariants>;

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <TextClassContext.Provider value={badgeTextVariants({ variant })}>
      <View className={cn(badgeVariants({ variant }), className)} {...props} />
    </TextClassContext.Provider>
  );
}

export { Badge, badgeTextVariants, badgeVariants };
export type { BadgeProps };
