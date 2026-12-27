// The question "Show you on public rankings?" on the phone, at the moments a player would decide
// (audit Dec 27, item 3): on Account once a record is linked (a sign-up linked after finishing the
// account, or past results claimed), and on a finished event's screen. Two plain buttons, nothing
// chosen for them, nothing sent until one is pressed. The rule and words are @runout/api/listing-ask,
// the same as the web's; the answer goes through PATCH /rankings/me, as My rankings' switch.
import { router } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { answerListing, LISTING_ASK, listingLead, shouldAskListing, type ListingDeps, type ListingMoment, type ListingWho } from "@runout/api/listing-ask";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { api } from "@/lib/api";
import { deviceStore } from "@/lib/device-store";
import { useSession } from "@/lib/use-session";
import { findMyPlayer } from "./calls";
import { phoneListingDeps } from "./listing-deps";

/**
 * The signed-in account and its first linked record, read only when `wanted` (a finished event's
 * screen), once per sign-in. Anything else: both null, and the ask stays away.
 */
export function useMyRecord(wanted: boolean): ListingWho {
  const session = useSession();
  const userId = session.status === "in" ? (session.userId ?? null) : null;
  const [who, setWho] = useState<{ userId: string; playerId: string | null } | null>(null);
  useEffect(() => {
    if (!wanted || !userId) return;
    const stop = new AbortController();
    void findMyPlayer(api, stop.signal).then((m) => {
      if (!stop.signal.aborted) setWho({ userId, playerId: m.kind === "player" ? m.playerId : null });
    });
    return () => stop.abort();
  }, [wanted, userId]);
  // Filed under who it was read for: after a switch, nothing until the new read lands.
  return who && who.userId === userId ? who : { userId: null, playerId: null };
}

type Shown = { who: string; kind: "ask" } | { who: string; kind: "done"; line: string };

export function ListingAsk({ who, moment, deps }: { who: ListingWho; moment: ListingMoment; deps?: ListingDeps }) {
  const made = useMemo(() => deps ?? phoneListingDeps(api, deviceStore()), [deps]);
  const key = `${who.userId ?? ""}:${who.playerId ?? ""}`;
  const [shown, setShown] = useState<Shown | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void shouldAskListing({ userId: who.userId, playerId: who.playerId }, made).then((ask) => {
      if (live && ask) setShown({ who: key, kind: "ask" });
    });
    return () => {
      live = false;
    };
    // who's fields are what the key is made of.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, made]);

  const mine = shown && shown.who === key ? shown : null;
  if (!mine || !who.userId) return null;
  const userId = who.userId;

  if (mine.kind === "done") {
    return (
      <View role="status" className="gap-1">
        <Text variant="muted">{mine.line}</Text>
        <Button variant="link" className="self-start px-0" onPress={() => router.push("/rankings/me" as never)}>
          <Text>My rankings</Text>
        </Button>
      </View>
    );
  }

  const answer = async (isPublic: boolean) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const r = await answerListing(userId, isPublic, made);
    setBusy(false);
    if (!r.ok) return setProblem(r.message);
    setShown({ who: key, kind: "done", line: r.line });
  };

  return (
    <Card aria-label={LISTING_ASK.title}>
      <CardHeader>
        <Text variant="caption">{listingLead(moment)}</Text>
        <CardTitle>{LISTING_ASK.title}</CardTitle>
        <CardDescription>{LISTING_ASK.body}</CardDescription>
      </CardHeader>
      <CardContent className="gap-2">
        <View className="flex-row gap-2">
          <Button className="flex-1" disabled={busy} onPress={() => void answer(true)}>
            <Text>{LISTING_ASK.yes}</Text>
          </Button>
          <Button variant="outline" className="flex-1" disabled={busy} onPress={() => void answer(false)}>
            <Text>{LISTING_ASK.no}</Text>
          </Button>
        </View>
        <Text variant="muted">{LISTING_ASK.change}</Text>
        {problem ? (
          <Text role="alert" className="text-small font-semibold text-destructive">
            {problem}
          </Text>
        ) : null}
      </CardContent>
    </Card>
  );
}
