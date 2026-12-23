// The top of the event screen: what someone needs before signing up (hall, date, entry, pot,
// spots left, who's in) and the Sign up button, or the line that says why there is none.
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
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
    <View className="gap-3">
      <View className="gap-1">
        {info.title && info.name ? <Text variant="caption">{info.title}</Text> : null}
        <Text variant="h1">{info.name || info.title || "Event"}</Text>
        <Text variant="muted">{facts.join(" · ")}</Text>
        {member && <Text className="text-small text-status-ok">{member}</Text>}
      </View>
      {before && info.signup.kind !== "none" && (
        <Card>
          <CardHeader>
            <Text variant="label" className="text-muted-foreground">
              {info.signedUp.length === 0 ? "Nobody has signed up yet" : `Signed up (${info.signedUp.length})`}
            </Text>
          </CardHeader>
          <CardContent className="gap-3">
            {info.signedUp.length > 0 && (
              <Text>
                {info.signedUp.slice(0, NAMES_SHOWN).join(", ")}
                {more > 0 ? ` and ${more} more` : ""}
              </Text>
            )}
            {info.waitlisted > 0 && (
              <Text variant="muted">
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
          </CardContent>
        </Card>
      )}
      {before && info.signup.kind === "none" && <Text variant="muted">{NO_SIGNUPS}</Text>}
      {!before && info.signup.kind === "closed" && info.stage !== "cancelled" && info.stage !== "done" && (
        <Text className="font-semibold">{info.signup.text}</Text>
      )}
    </View>
  );
}
