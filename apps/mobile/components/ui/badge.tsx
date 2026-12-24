// From React Native Reusables (MIT, github.com/founded-labs/react-native-reusables, registry/nativewind/components/ui,
// Dec 22, 2026), changed only to fit the design kit and the v1 look (/tmp/team/design/v1-look.md, "Status pills"):
// pills are round, text is caption size, and the variants are the kit's status pills, not stock colours.
// LIVE is yellow on accent-soft with a dot, Up next an outline, ok (Paid) green text with no fill,
// waiting muted, caution ("Full, 2 waiting") orange text with no outline, like ok (review 3). This is the app's one status pill.
import { cva, type VariantProps } from "class-variance-authority";
import { View, type ViewProps } from "react-native";
import { TextClassContext } from "@/components/ui/text";
import { cn } from "@/lib/utils";

const badgeVariants = cva("shrink-0 flex-row items-center gap-1.5 self-start rounded-full border px-2.5 py-0.5", {
  variants: {
    variant: {
      live: "bg-accent border-transparent",
      outline: "border-input bg-transparent",
      ok: "border-transparent bg-transparent",
      muted: "bg-raised border-transparent",
      caution: "border-transparent bg-transparent",
    },
  },
  defaultVariants: { variant: "outline" },
});

const badgeTextVariants = cva("text-caption font-bold uppercase tracking-wider", {
  variants: {
    variant: {
      live: "text-primary",
      outline: "text-foreground",
      ok: "text-status-ok",
      muted: "text-muted-foreground",
      caution: "text-status-caution",
    },
  },
  defaultVariants: { variant: "outline" },
});

type BadgeProps = ViewProps & VariantProps<typeof badgeVariants>;

function Badge({ className, variant, children, ...props }: BadgeProps) {
  return (
    <TextClassContext.Provider value={badgeTextVariants({ variant })}>
      <View className={cn(badgeVariants({ variant }), className)} {...props}>
        {variant === "live" ? <View className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden /> : null}
        {children}
      </View>
    </TextClassContext.Provider>
  );
}

export { Badge, badgeTextVariants, badgeVariants };
export type { BadgeProps };
