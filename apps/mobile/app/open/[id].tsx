// /open/<event id>?from=live|join: every event link lands here first (lib/links.ts). It looks
// the event up and then opens /event/<id> (on its results once finished), or Not found for a
// deleted event or an id that never existed. Never opens anything outside Runout.
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { NotFoundView } from "@/components/links/not-found";
import { LoadingScreen } from "@/components/pool/bits";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { destination, eventLink, type From } from "@/lib/links";
import { configFromEnv, fetchPublicEvent } from "@/lib/public-event";

const config = configFromEnv();
type Load = "loading" | "not-found" | "error";

export default function OpenEvent() {
  const params = useLocalSearchParams<{ id: string; from?: string }>();
  const from: From = params.from === "live" || params.from === "join" ? params.from : "event";
  // The id is checked the same way a link's is, so a hand-made path can't reach the lookup.
  const id = eventLink(`runout://event/${params.id ?? ""}`)?.eventId ?? null;
  const [load, setLoad] = useState<Load>(id ? "loading" : "not-found");
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => {
    setLoad("loading");
    setAttempt((n) => n + 1);
  }, []);

  useEffect(() => {
    // Without the Supabase settings (a local build) the event screen does its own explaining.
    if (!id || !config) {
      if (id) router.replace(`/event/${id}`);
      return;
    }
    const request = new AbortController();
    fetchPublicEvent(id, config, { signal: request.signal }).then((fetched) => {
      if (request.signal.aborted) return;
      const next = destination(id, from, fetched);
      if (next.kind === "event") router.replace(next.href as never);
      else setLoad(next.kind);
    });
    return () => request.abort();
  }, [id, from, attempt]);

  if (load === "not-found") {
    return (
      <NotFoundView
        title="We can't find this event"
        body="The director may have deleted it, or the link is wrong. Ask them for a new link, or scan the QR code at the hall."
      />
    );
  }
  if (load === "error") {
    return (
      <Screen className="flex-grow justify-center">
        <View className="items-center gap-3">
          <Text variant="h1" className="text-center">
            Couldn't reach Runout
          </Text>
          <Text variant="lead" className="text-center">
            Check your connection and try again.
          </Text>
        </View>
        <View className="gap-3">
          <Button size="lg" onPress={retry}>
            <Text>Try again</Text>
          </Button>
          <Button variant="outline" size="lg" onPress={() => router.replace("/")}>
            <Text>Go to Home</Text>
          </Button>
        </View>
      </Screen>
    );
  }
  return (
    // Grey shapes of the event screen while it's looked up, as the hall page does (review 3).
    <Screen>
      <LoadingScreen label="Opening the event" />
    </Screen>
  );
}
