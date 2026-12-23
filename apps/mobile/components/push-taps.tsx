// Opens the event (on the match, when there is one) for a tapped table call or waiting-list
// notification: the tap that opened the app from closed, and taps while it runs. Data the
// app didn't send is ignored (lib/push.ts tapPath). Mounted once in the root layout.
import { router, useRootNavigationState } from "expo-router";
import { useEffect } from "react";
import { listenForTaps } from "@/lib/push";
import { pushNative } from "@/lib/push-device";

export function PushTaps(): null {
  // Navigating before the root navigator is mounted throws, so wait until it has a key.
  const ready = Boolean(useRootNavigationState()?.key);

  useEffect(() => {
    if (!ready) return;
    return listenForTaps(pushNative, (path) => router.push(path));
  }, [ready]);

  return null;
}
