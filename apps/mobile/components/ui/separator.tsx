// React Native Reusables' Separator, drawn as a plain hairline View: the registry's version needs
// @rn-primitives/separator, which isn't in the lockfile. Same name and props, so the registry
// part can replace it later with no change at the call sites.
import { View, type ViewProps } from "react-native";
import { cn } from "@/lib/utils";

function Separator({ className, orientation = "horizontal", ...props }: ViewProps & { orientation?: "horizontal" | "vertical" }) {
  return <View aria-hidden className={cn("shrink-0 bg-border", orientation === "horizontal" ? "h-px w-full" : "h-full w-px", className)} {...props} />;
}

export { Separator };
