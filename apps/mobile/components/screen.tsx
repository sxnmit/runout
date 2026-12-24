// One screen's frame: below the status bar (or the stack's Back header), scrolling, with the
// kit's 16 px edge so every screen's text starts at the same spot.
import { HeaderShownContext } from "expo-router/react-navigation";
import { use } from "react";
import { Platform, ScrollView } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { screenTopPadding, showsScrollBar } from "@/lib/back";
import { cn } from "@/lib/utils";

export function Screen({ className, children }: { className?: string; children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  // True under the root stack's header (components/stack-header.tsx), which already clears
  // the status bar.
  const headerShown = use(HeaderShownContext);
  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName={cn("gap-6 px-4 pb-8", className)}
      contentContainerStyle={{ paddingTop: screenTopPadding(headerShown, insets.top) }}
      keyboardShouldPersistTaps="handled"
      // The phone web build drew a desktop scrollbar inside the screen; react-native-web hides it with this.
      showsVerticalScrollIndicator={showsScrollBar(Platform.OS)}
    >
      {children}
    </ScrollView>
  );
}
