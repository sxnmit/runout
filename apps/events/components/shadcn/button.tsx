// From shadcn/ui (MIT, ui.shadcn.com, registry new-york-v4 button, Dec 2026), changed only to fit the
// design kit: kit colours, type and corners, 44 px tap targets (48 for the default size, like the
// site's .btn), solid borders and no underline spelled out (preflight is off on the web). A link
// styled as a button takes buttonVariants() on its own element instead of asChild, so no Radix Slot.
import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { cn } from "@/lib/cn";

const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-control border border-solid text-small font-semibold no-underline transition-colors duration-150 disabled:cursor-default disabled:opacity-45",
  {
    variants: {
      variant: {
        default: "border-primary bg-primary text-primary-foreground hover:bg-primary-strong hover:border-primary-strong",
        outline: "border-border bg-card text-foreground hover:bg-raised",
        secondary: "border-transparent bg-secondary text-secondary-foreground hover:bg-raised",
        ghost: "border-transparent bg-transparent text-foreground hover:bg-raised",
        destructive: "border-border bg-card text-destructive hover:bg-raised",
      },
      size: {
        default: "min-h-12 px-4",
        sm: "min-h-11 px-3 text-caption",
        lg: "min-h-12 px-6 text-body",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

function Button({ className, variant, size, ...props }: React.ComponentProps<"button"> & VariantProps<typeof buttonVariants>) {
  return <button data-slot="button" className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}

export { Button, buttonVariants };
