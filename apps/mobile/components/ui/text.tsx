// From React Native Reusables (MIT, github.com/founded-labs/react-native-reusables, registry/nativewind/components/ui,
// Dec 22, 2026), changed only to fit the design kit: kit type sizes and corners, no dark: or stock colours,
// 44 px tap targets, destructive text that passes contrast. More: README.md, "The mobile app".
import { Slot } from "@rn-primitives/slot";
import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { Platform, Text as RNText, type Role } from "react-native";
import { cn } from "@/lib/utils";

const textVariants = cva(cn("text-foreground text-body", Platform.select({ web: "select-text" })), {
  variants: {
    variant: {
      default: "",
      display: "font-bold tracking-tight text-display",
      h1: "font-bold tracking-tight text-title",
      h2: "font-semibold tracking-tight text-subhead",
      h3: "font-semibold text-body",
      lead: "text-muted-foreground text-subhead",
      small: "text-small",
      muted: "text-muted-foreground text-small",
      caption: "text-muted-foreground text-caption",
      label: "font-semibold text-small",
    },
  },
  defaultVariants: { variant: "default" },
});

type TextVariantProps = VariantProps<typeof textVariants>;
type TextVariant = NonNullable<TextVariantProps["variant"]>;

const ROLE: Partial<Record<TextVariant, Role>> = { display: "heading", h1: "heading", h2: "heading", h3: "heading" };
const ARIA_LEVEL: Partial<Record<TextVariant, number>> = { display: 1, h1: 1, h2: 2, h3: 3 };

/**
 * The quiet variants keep their grey inside a parent that hands down a text colour (a Card hands
 * down card-foreground), so "muted" is never drawn in ink just because it sits in a card.
 */
const QUIET: Partial<Record<TextVariant, string>> = { lead: "text-muted-foreground", muted: "text-muted-foreground", caption: "text-muted-foreground" };

/** The class a parent (a Button, a Card) hands to the Text inside it. */
const TextClassContext = React.createContext<string | undefined>(undefined);

function Text({
  className,
  asChild = false,
  variant = "default",
  ...props
}: React.ComponentProps<typeof RNText> & React.RefAttributes<RNText> & TextVariantProps & { asChild?: boolean }) {
  const textClass = React.useContext(TextClassContext);
  const Component = asChild ? Slot : RNText;
  return (
    <Component
      className={cn(textVariants({ variant }), textClass, variant ? QUIET[variant] : undefined, className)}
      role={variant ? ROLE[variant] : undefined}
      aria-level={variant ? ARIA_LEVEL[variant] : undefined}
      {...props}
    />
  );
}

export { Text, TextClassContext, textVariants };
