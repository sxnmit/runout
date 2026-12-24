// From shadcn/ui (MIT, ui.shadcn.com, registry new-york-v4 badge, Dec 2026), changed only to fit the
// design kit: the phone's Badge variants (live is yellow on accent-soft, ok is green text, outline is
// muted), kit type and corners, solid borders spelled out (preflight is off on the web).
import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { cn } from "@/lib/cn";

const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-solid px-2.5 py-0.5 text-caption font-bold uppercase tracking-[0.08em]",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground",
        live: "border-transparent bg-accent text-primary",
        secondary: "border-transparent bg-secondary text-secondary-foreground",
        outline: "border-border text-muted-foreground",
        ok: "border-status-ok text-status-ok",
        caution: "border-status-caution text-status-caution",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

function Badge({ className, variant, ...props }: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return <span data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
