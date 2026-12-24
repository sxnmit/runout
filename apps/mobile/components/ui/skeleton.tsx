// React Native Reusables' Skeleton without its pulse (v1 look: nothing pulses or loops on working
// screens). Grey shapes of the real layout stand in while a list loads.
import { View, type ViewProps } from "react-native";
import { cn } from "@/lib/utils";

function Skeleton({ className, ...props }: ViewProps) {
  return <View aria-hidden className={cn("rounded-control bg-raised", className)} {...props} />;
}

export { Skeleton };
