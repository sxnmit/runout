// The app's root: the kit's styles (global.css), the one dark theme, and the safe areas.
import "../global.css";
// Loads the sign-in client, which gives lib/api.ts the signed-in person's token.
import "@/lib/auth";
import { DarkTheme, Stack, ThemeProvider } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { WelcomeSheet } from "@/components/links/welcome";
import { PushTaps } from "@/components/push-taps";

// Navigation draws nothing of its own: every screen sits on the kit's ground colour, set by
// class on the root view, so no colour is written here.
const theme = { ...DarkTheme, colors: { ...DarkTheme.colors, background: "transparent", card: "transparent" } };

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider value={theme}>
        <View className="flex-1 bg-background">
          <StatusBar style="light" />
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: "transparent" } }} />
          <WelcomeSheet />
          <PushTaps />
        </View>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
