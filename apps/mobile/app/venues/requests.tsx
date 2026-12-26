// /venues/requests: events asking to play at the halls this account owns or manages
// (docs/decisions/0050-event-at-a-hall.md), as the web's list on a venue's staff and
// memberships pages. Each shows the event's name and date and when it asked, never who asked.
// Accept puts it at the hall (its members see their member price); Turn down tells its director
// on the event's card. Nobody is emailed or texted. Opened from the Me tab.
import { answeredWords, requestLine, type HallRequestItem } from "@runout/domain/director/event-hall";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { api } from "@/lib/api";
import { SIGN_IN_ROUTE, answerHall, myHallRequests, type HallWithRequests } from "@/lib/director/event-hall";
import { useSession } from "@/lib/use-session";

const day = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { month: "short", day: "numeric" });

export default function HallRequestsScreen() {
  const session = useSession();
  const signedIn = session.status === "in";
  const [halls, setHalls] = useState<HallWithRequests[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState<{ text: string; failed: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);

  const load = async () => {
    const r = await myHallRequests(api);
    if (r.ok) {
      setHalls(r.data);
      setProblem(null);
    } else setProblem(r.message);
  };
  useEffect(() => {
    if (!signedIn) return;
    // Read again whenever who is signed in changes, after the draw.
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [signedIn]);

  const answer = async (hall: HallWithRequests, r: HallRequestItem, accept: boolean) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    const sent = await answerHall(api, hall.venueId, r.eventId, accept);
    sending.current = false;
    setBusy(false);
    setSaid(sent.ok ? { text: answeredWords(accept, r.name, hall.name), failed: false } : { text: sent.message, failed: true });
    await load();
  };

  return (
    <Screen>
      <View className="gap-1">
        <Text variant="caption" className="font-semibold uppercase text-primary">
          Your halls
        </Text>
        <Text variant="h1">Events asking to play here</Text>
        <Text variant="muted">Directors ask from their event. Accept puts it at your hall, so your members see their member price on its sign-up page. Nobody is emailed or texted.</Text>
      </View>
      {session.status === "off" ? (
        <Text variant="muted">This version of the app can&apos;t sign in.</Text>
      ) : session.status === "loading" ? (
        <Text variant="muted">Loading</Text>
      ) : !signedIn ? (
        <View className="gap-2">
          <Text>Sign in as a hall&apos;s owner or a manager to see the events asking to play there.</Text>
          <Button onPress={() => router.push(SIGN_IN_ROUTE)}>
            <Text>Sign in</Text>
          </Button>
        </View>
      ) : (
        <>
          {said ? (
            <Text role={said.failed ? "alert" : "status"} aria-live="polite" className={said.failed ? "text-small font-semibold text-destructive" : "text-small font-semibold text-primary"}>
              {said.text}
            </Text>
          ) : null}
          {problem ? (
            <View className="gap-2">
              <Text role="alert" className="text-small font-semibold text-destructive">
                {problem}
              </Text>
              <Button variant="outline" onPress={() => void load()}>
                <Text>Try again</Text>
              </Button>
            </View>
          ) : halls === null ? (
            <Text variant="muted">Loading</Text>
          ) : halls.length === 0 ? (
            <Text variant="muted">You don&apos;t own or manage a hall in Runout. A hall&apos;s owner can invite you as a manager.</Text>
          ) : (
            halls.map((hall) => (
              <Card key={hall.venueId}>
                <CardHeader>
                  <CardTitle>{hall.name}</CardTitle>
                  <CardDescription>
                    {hall.problem ?? (hall.requests && hall.requests.length > 0 ? `${hall.requests.length} waiting` : "No events are asking right now.")}
                  </CardDescription>
                </CardHeader>
                {hall.requests && hall.requests.length > 0 ? (
                  <CardContent className="gap-3">
                    {hall.requests.map((r) => {
                      const line = requestLine(r, day);
                      return (
                        <View key={r.eventId} className="gap-2 rounded-box border border-border px-3 py-3">
                          <Text className="font-semibold">{line.title}</Text>
                          <Text variant="muted">{line.detail}</Text>
                          <View className="flex-row gap-2">
                            <Button className="flex-1" disabled={busy} onPress={() => void answer(hall, r, true)}>
                              <Text>Accept</Text>
                            </Button>
                            <Button className="flex-1" variant="outline" disabled={busy} onPress={() => void answer(hall, r, false)}>
                              <Text>Turn down</Text>
                            </Button>
                          </View>
                        </View>
                      );
                    })}
                  </CardContent>
                ) : null}
              </Card>
            ))
          )}
        </>
      )}
    </Screen>
  );
}
