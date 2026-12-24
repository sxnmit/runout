// From React Native Reusables (MIT, github.com/founded-labs/react-native-reusables, registry/nativewind/components/ui,
// Dec 22, 2026), changed only to fit the design kit: kit type sizes and corners, no dark: or stock colours,
// 44 px tap targets, destructive text that passes contrast. More: README.md, "The mobile app".
import { cva, type VariantProps } from "class-variance-authority";
import { Platform, Pressable } from "react-native";
import { TextClassContext } from "@/components/ui/text";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  cn(
    "group shrink-0 flex-row items-center justify-center gap-2 rounded-control",
    Platform.select({
      web: "focus-visible:ring-ring whitespace-nowrap outline-none transition-all focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none",
    }),
  ),
  {
    variants: {
      variant: {
        default: cn("bg-primary active:bg-primary/90", Platform.select({ web: "hover:bg-primary/90" })),
        destructive: cn("bg-destructive active:bg-destructive/90", Platform.select({ web: "hover:bg-destructive/90" })),
        outline: cn("border-input bg-card active:bg-accent border", Platform.select({ web: "hover:bg-accent" })),
        secondary: cn("bg-secondary active:bg-secondary/80", Platform.select({ web: "hover:bg-secondary/80" })),
        ghost: cn("active:bg-accent", Platform.select({ web: "hover:bg-accent" })),
        link: "",
      },
      size: {
        default: "min-h-11 px-4 py-2",
        sm: "min-h-11 gap-1.5 px-3",
        lg: "min-h-12 px-6",
        icon: "h-11 w-11",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

const buttonTextVariants = cva(cn("text-foreground text-small font-semibold", Platform.select({ web: "pointer-events-none transition-colors" })), {
  variants: {
    variant: {
      default: "text-primary-foreground",
      destructive: "text-destructive-foreground",
      outline: "group-active:text-accent-foreground",
      secondary: "text-secondary-foreground",
      ghost: "group-active:text-accent-foreground",
      link: cn("text-primary group-active:underline", Platform.select({ web: "underline-offset-4 hover:underline group-hover:underline" })),
    },
    size: { default: "", sm: "", lg: "text-body", icon: "" },
  },
  defaultVariants: { variant: "default", size: "default" },
});

type ButtonProps = React.ComponentProps<typeof Pressable> & React.RefAttributes<typeof Pressable> & VariantProps<typeof buttonVariants>;

function Button({ className, variant, size, ...props }: ButtonProps) {
  return (
    <TextClassContext.Provider value={buttonTextVariants({ variant, size })}>
      <Pressable className={cn(props.disabled && "opacity-50", buttonVariants({ variant, size }), className)} role="button" {...props} />
    </TextClassContext.Provider>
  );
}

export { Button, buttonTextVariants, buttonVariants };
export type { ButtonProps };
