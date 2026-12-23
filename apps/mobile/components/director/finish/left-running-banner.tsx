// DMS5 "Did this tournament finish?" banner, shown by the event shell above every tab when an
// event has been left running for 12 quiet hours (the web's LeftRunningBanner). The rule, the
// buttons and the "Still playing" time are in left-running.ts; this file only draws them.
// "Still playing" is kept on this phone only (DMS1's copy store from lib/director/device.ts), and
// is forgotten when the copy held here is finished, or reopened after a cancel.
// Contract: apps/mobile/tests/dms5-contract.md.
import type { Tournament } from "@runout/domain/engine";
import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { useOpenDirectorEvent } from "@/components/director/event-context";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { copyStore } from "@/lib/director/device";
import {
  LEFT_RUNNING_TEXT,
  LEFT_RUNNING_TITLE,
  bannerActions,
  createStillPlaying,
  forgetsStillPlaying,
  showLeftRunning,
  type BannerAction,
} from "./left-running";

/** How often the banner looks at the clock again. The quiet time is 12 hours, so a minute is plenty. */
const TICK_MS = 60_000;

/** End early opens DMS6's manage screen, which isn't built yet: the button stays hidden until it is. */
const SHOWN: BannerAction["label"][] = ["Finish it", "Still playing"];

export function LeftRunningBanner({ id }: { id: string }) {
  const event = useOpenDirectorEvent<Tournament>();
  const still = useMemo(() => createStillPlaying(copyStore()), []);
  // undefined until the time kept on this phone has been read, so the banner never flashes up.
  const [since, setSince] = useState<number | null | undefined>(undefined);
  const [now, setNow] = useState(() => Date.now());
  const t = event.saved?.t;
  const status = t?.status;
  const cancelled = t?.cancelled;

  useEffect(() => {
    let open = true;
    void still.get(id).then((at) => {
      if (open) setSince(at);
    });
    return () => {
      open = false;
    };
  }, [id, still]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);

  // As the web's applyAndForget, but watching the copy held here, so a finish on the laptop clears it too.
  const before = useRef<Pick<Tournament, "status" | "cancelled"> | null>(null);
  useEffect(() => {
    if (!status) return;
    const prev = before.current;
    const next = { status: status as Tournament["status"], cancelled };
    before.current = next;
    if (prev && forgetsStillPlaying(prev, next)) {
      void still.forget(id).then(() => setSince(null));
    }
  }, [id, still, status, cancelled]);

  const press = useCallback(
    async (action: BannerAction) => {
      if (action.href) return router.push(action.href);
      const at = Date.now();
      await still.say(id, at);
      setSince(at);
    },
    [id, still],
  );

  if (!t || since === undefined || !showLeftRunning(t, now, since)) return null;

  return (
    <View className="px-4 pt-4">
      <Card role="status" aria-label={LEFT_RUNNING_TITLE} className="border-status-caution">
        <CardHeader>
          <CardTitle>{LEFT_RUNNING_TITLE}</CardTitle>
          <CardDescription>{LEFT_RUNNING_TEXT}</CardDescription>
        </CardHeader>
        <CardContent className="flex-row flex-wrap gap-2">
          {bannerActions(id)
            .filter((a) => SHOWN.includes(a.label))
            .map((action) => (
              <Button key={action.label} variant={action.label === "Finish it" ? "default" : "outline"} onPress={() => void press(action)}>
                <Text>{action.label}</Text>
              </Button>
            ))}
        </CardContent>
      </Card>
    </View>
  );
}
