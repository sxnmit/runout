// DMS6 cancelled banner, shown by the event shell above every tab while the event is called off
// (the web's CancelledBanner). The words are cancelledBanner's (manage-view.ts); Reopen goes
// through the open event's apply, so it saves like any other change and Undo takes it back.
// Contract: apps/mobile/tests/dms6-contract.md.
import type { Tournament } from "@runout/domain/engine";
import { useState } from "react";
import { View } from "react-native";
import { useOpenDirectorEvent } from "@/components/director/event-context";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { cancelledBanner, reopenStep } from "./manage-view";

/** `reopen`: false on the manage screen, whose menu has its own Reopen the event, so it shows once (QA F15). */
export function CancelledBanner({ reopen: offerReopen = true }: { reopen?: boolean } = {}) {
  const event = useOpenDirectorEvent<Tournament>();
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const t = event.saved?.t;
  const banner = t ? cancelledBanner(t) : null;
  if (!banner) return null;

  const reopen = async () => {
    if (busy) return;
    setBusy(true);
    const done = await event.apply(reopenStep());
    setBusy(false);
    setProblem(done.ok ? null : done.message);
  };

  return (
    <View className="px-4 pt-4">
      <Card role="status" aria-label={banner.title} className="border-status-caution">
        <CardHeader>
          <CardTitle>{banner.title}</CardTitle>
          <CardDescription>{banner.text}</CardDescription>
        </CardHeader>
        <CardContent className="gap-2">
          {offerReopen ? (
            <Button variant="outline" className="self-start" disabled={busy} onPress={() => void reopen()}>
              <Text>{banner.reopen}</Text>
            </Button>
          ) : null}
          {problem ? (
            <Text role="alert" className="text-small font-semibold text-status-caution">
              {problem}
            </Text>
          ) : null}
        </CardContent>
      </Card>
    </View>
  );
}
