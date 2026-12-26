// /rankings/me: "My rankings". Opens the signed-in player's own page, where they can show
// or hide themself and appeal a match. Signed out, or with no player linked yet, it says so.
import { router } from "expo-router";
import { useEffect } from "react";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { findMyPlayer, type MyPlayer } from "@/components/rankings/calls";
import { BackButton, FargoNote, StateCard } from "@/components/rankings/parts";
import { api, type ApiCall } from "@/lib/api";
import { useCall } from "@/components/rankings/use-call";
import { accountKey, untilSignInKnown } from "@/lib/sign-in-key";
import { useSignInKey } from "@/lib/use-session";

const asCall = (m: MyPlayer): ApiCall<MyPlayer> => ({ ok: true, data: m, status: 200 });

export default function MyRankingsScreen() {
  // Keyed by who is signed in, so the last person's player page is never opened for the next one.
  const who = useSignInKey();
  const { call, retry, busy } = useCall(accountKey(who, "me"), async (signal) => (who === null ? untilSignInKnown() : asCall(await findMyPlayer(api, signal))));
  const me = call?.ok ? call.data : null;

  useEffect(() => {
    if (me?.kind === "player") router.replace(`/rankings/players/${encodeURIComponent(me.playerId)}`);
  }, [me]);

  return (
    <Screen>
      <BackButton />
      <Text variant="h1">My rankings</Text>
      {me === null || me.kind === "player" ? (
        <StateCard title="Finding your rankings" />
      ) : me.kind === "signed-out" || me.kind === "no-account" ? (
        <>
          <StateCard
            title={me.kind === "signed-out" ? "Sign in to see your rankings" : "Finish setting up your account"}
            message="Your rankings page lets you choose whether you show up on public leaderboards and appeal a result."
          />
          <Button className="self-start" onPress={() => router.push("/account")}>
            <Text>{me.kind === "signed-out" ? "Sign in" : "Go to your account"}</Text>
          </Button>
        </>
      ) : me.kind === "none" ? (
        <StateCard
          title="No player linked yet"
          message="Your account isn't linked to a player yet. Once you link a tournament sign-up to your account, your rating and matches show up here."
        />
      ) : (
        <StateCard title="Couldn't find your rankings" message={me.message} onRetry={retry} busy={busy} />
      )}
      <FargoNote />
    </Screen>
  );
}
