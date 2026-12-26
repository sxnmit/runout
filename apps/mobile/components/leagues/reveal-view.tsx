// A View that brings itself into view when it first shows (reveal.ts). League screens wrap a
// confirm step in it.

import { useEffect, useRef } from "react";
import { View } from "react-native";
import { reveal } from "./reveal.ts";

export function Reveal({ className, children }: { className?: string; children: React.ReactNode }) {
  const ref = useRef<React.ComponentRef<typeof View>>(null);
  useEffect(() => {
    reveal(ref.current);
  }, []);
  return (
    <View ref={ref} className={className}>
      {children}
    </View>
  );
}
