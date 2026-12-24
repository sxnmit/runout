// The top of the event screen: what someone needs before signing up (hall, date, entry, pot,
// spots left, who's in) and the Sign up button, or the line that says why there is none.
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { Overline } from "@/components/pool/bits";
import { Badge } from "@/components/ui/badge";
import { Text } from "@/components/ui/text";
import { deviceStore } from "@/lib/device-store";
import { createSignupCodes, type SignupCode } from "@/lib/signup-codes";
import { mySignup, NO_SIGNUPS, type Info } from "./model";

/** Names shown before "and 12 more": a full 64-player list belongs on the Standings tab. */
const NAMES_SHOWN = 12;

const codes = createSignupCodes(deviceStore());

/** The sign-up this phone saved for the event, read again each time the screen comes back into view. */
function useSavedSignup(id: string): SignupCode | null {
  const [saved, setSaved] = useState<SignupCode | null>(null);
  useFocusEffect(
    useCallback(() => {
      let live = true;
      codes.get(id).then(
        (got) => live && setSaved(got),
        () => live && setSaved(null),
      );
      return () => {
        live = false;
      };
    }, [id]),
  );
  return saved;
}

export function InfoHeader({ id, info, hall, member }: { id: string; info: Info; hall: string | null; member: string | null }) {
  const facts = [hall, info.date, info.entry, info.pot, info.spots].filter((x): x is string => Boolean(x));
  const before = info.stage === null || info.stage === "setup";
  const more = info.signedUp.length - NAMES_SHOWN;
  const mine = mySignup(info.signedUp, useSavedSignup(id));
  return (
    <View className="gap-4">
      <View className="gap-1.5">
        {info.stage === "running" || (info.title && info.name) ? (
          <View className="flex-row flex-wrap items-center gap-2">
            {info.stage === "running" ? <Badge variant="live"><Text>Live</Text></Badge> : null}
            {info.title && info.name ? <Overline className={info.stage === "running" ? "text-primary" : undefined}>{info.title}</Overline> : null}
          </View>
        ) : null}
        <Text variant="h1">{info.name || info.title || "Event"}</Text>
        <Text variant="muted" style={{ fontVariant: ["tabular-nums"] }}>
          {facts.join(" · ")}
        </Text>
        {member && <Text className="text-small font-semibold text-status-ok">{member}</Text>}
      </View>
      {before && info.signup.kind !== "none" && (
        <View className="gap-3 rounded-box border border-border bg-card p-4">
          <View className="flex-row items-baseline justify-between gap-3">
            <Overline>{info.signedUp.length === 0 ? "Nobody has signed up yet" : "Signed up"}</Overline>
            {info.signedUp.length > 0 ? (
              <Text className="text-subhead font-bold" style={{ fontVariant: ["tabular-nums"] }} accessibilityLabel={`Signed up (${info.signedUp.length})`}>
                {info.signedUp.length}
              </Text>
            ) : null}
          </View>
          {info.signedUp.length > 0 && (
            <Text className="text-body">
              {info.signedUp.slice(0, NAMES_SHOWN).join(", ")}
              <Text className="text-muted-foreground">{more > 0 ? ` and ${more} more` : ""}</Text>
            </Text>
          )}
          {info.waitlisted > 0 && (
            <Text variant="muted" style={{ fontVariant: ["tabular-nums"] }}>
              {info.waitlisted} on the waiting list
            </Text>
          )}
          {mine.kind !== "none" ? (
            // Signed up on this phone: say so, and send them to their sign-ups, not the form again.
            <View className="gap-2">
              <Text className={mine.kind === "in" ? "font-semibold text-status-ok" : "font-semibold"}>{mine.text}</Text>
              <Button variant="outline" size="lg" onPress={() => router.push("/me/signups" as never)}>
                <Text>See my sign-ups</Text>
              </Button>
            </View>
          ) : info.signup.kind === "open" ? (
            <Button size="lg" onPress={() => router.push(`/signup/${encodeURIComponent(id)}` as never)}>
              <Text>{info.spots === "Full" ? "Join the waiting list" : "Sign up"}</Text>
            </Button>
          ) : (
            <Text className="font-semibold">{info.signup.text}</Text>
          )}
        </View>
      )}
      {before && info.signup.kind === "none" && <Text variant="muted">{NO_SIGNUPS}</Text>}
      {!before && info.signup.kind === "closed" && info.stage !== "cancelled" && info.stage !== "done" && (
        <Text variant="muted" className="font-semibold">
          {info.signup.text}
        </Text>
      )}
    </View>
  );
}
