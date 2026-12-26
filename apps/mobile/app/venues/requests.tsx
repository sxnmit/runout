// /venues/requests: events asking to play at the halls this account owns or manages
// (docs/decisions/0050-event-at-a-hall.md), as the web's list on a venue's staff and
// memberships pages. Each shows the event's name and date and when it asked, never who asked.
// Accept puts it at the hall (its members see their member price); Turn down tells its director
// on the event's card. Nobody is emailed or texted. Opened from the Me tab.
import { answeredWords, hallDay, requestLine, type HallRequestItem } from "@runout/domain/director/event-hall";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { api } from "@/lib/api";
import { SIGN_IN_ROUTE, answerHall, myHallRequests, type HallWithRequests } from "@/lib/director/event-hall";
import { signInKey } from "@/lib/sign-in-key";
import { useSession } from "@/lib/use-session";

export default function HallRequestsScreen() {
  const session = useSession();
  const signedIn = session.status === "in";
  // Who is signed in, as a restart key (lib/sign-in-key.ts): it changes on a switch straight
  // from one account to another (Supabase sends SIGNED_IN with no SIGNED_OUT), not only on in/out.
  const who = signInKey(session);
  const whoNow = useRef(who);
  // What was read, and for whom: another account's halls and requests are never shown.
  const [got, setGot] = useState<{ who: string | null; halls: HallWithRequests[] | null; problem: string | null } | null>(null);
  const [saidAt, setSaid] = useState<{ who: string | null; text: string; failed: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const mine = got?.who === who ? got : null;
  const halls = mine?.halls ?? null;
  const problem = mine?.problem ?? null;
  const said = saidAt?.who === who ? saidAt : null;

  const load = async () => {
    const asked = whoNow.current;
    const r = await myHallRequests(api);
    // A reply for an account that has since signed out or switched is dropped.
    if (whoNow.current !== asked) return;
    setGot((was) => (r.ok ? { who: asked, halls: r.data, problem: null } : { who: asked, halls: was?.who === asked ? was.halls : null, problem: r.message }));
  };
  // Kept current before the read below, so a reply for an earlier account can be told apart.
  useEffect(() => {
    whoNow.current = who;
  }, [who]);
  useEffect(() => {
    if (!signedIn) return;
    // Read again whenever who is signed in changes, after the draw.
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [who]);

  const answer = async (hall: HallWithRequests, r: HallRequestItem, accept: boolean) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    const asked = whoNow.current;
    const sent = await answerHall(api, hall.venueId, r.eventId, accept);
    sending.current = false;
    setBusy(false);
    setSaid(sent.ok ? { who: asked, text: answeredWords(accept, r.name, hall.name), failed: false } : { who: asked, text: sent.message, failed: true });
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
                      const line = requestLine(r, hallDay);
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
