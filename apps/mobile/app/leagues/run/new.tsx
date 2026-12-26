// /leagues/run/new: make a league from the phone (docs/decisions/0043 D-P03). Signed in only:
// the league is made, linked to the account with the key it answered, and the same link step
// gives this phone its own device key for this league alone (no other key on the phone changes).
// The key is kept only for the account signed in when Make the league was pressed. The raw key
// stays in memory for Try again or Discard only, and is never kept or shown.
import { router, type Href } from "expo-router";
import { useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { appLeagueDeps } from "@/components/leagues/app-deps";
import { claimHere } from "@/lib/device-access";
import { phoneAccessDeps } from "@/lib/device-access-app";
import { discardLeague, finishLeague, LIMITS, makeLeague, RUN_HOME, runLeaguePath, type MakeDeps, type Made } from "@/components/leagues/operator";
import { operatorKeys, signedInAccount } from "@/components/leagues/operator-app";
import { Field, Notice, Said } from "@/components/leagues/parts";
import { useAccountId } from "@/components/leagues/use-operator";

export default function NewLeague() {
  const account = useAccountId();
  const [name, setName] = useState("");
  const [made, setMade] = useState<Made | null>(null);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const deps: MakeDeps = useMemo(
    () => ({
      api: appLeagueDeps().api,
      account: signedInAccount,
      async claim(leagueId, operatorKey) {
        const r = await claimHere(phoneAccessDeps(), "league", leagueId, operatorKey);
        return r.ok ? { ok: true, key: r.data.key ?? null } : { ok: false, code: r.code };
      },
      keep: (e) => operatorKeys().put({ ...e, at: new Date().toISOString() }),
    }),
    [],
  );
  const step = async (work: () => Promise<Made>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      const out = await work();
      setMade(out);
      if (out.state === "done") router.replace(runLeaguePath(out.leagueId) as Href);
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  if (account === undefined) return <Screen><Notice title="Loading" /></Screen>;
  if (!account) {
    return (
      <Screen>
        <Text variant="h1">Make a league</Text>
        <Notice title="Sign in to make a league" text="A league you make is linked to your account, so you can run it from any phone or browser you sign in on." />
        <Button onPress={() => router.push("/account/sign-in" as Href)}>
          <Text>Sign in</Text>
        </Button>
      </Screen>
    );
  }
  if (made?.state === "pending") {
    const pending = made;
    return (
      <Screen>
        <Text variant="h1">{pending.name}</Text>
        <Card role="alert">
          <CardHeader>
            <CardTitle>Not on this phone yet</CardTitle>
            <CardDescription>{pending.message}</CardDescription>
          </CardHeader>
          <CardFooter className="flex-wrap">
            <Button disabled={busy} aria-busy={busy} onPress={() => void step(() => finishLeague(deps, pending))}>
              <Text>{busy ? "Trying again" : "Try again"}</Text>
            </Button>
            <Button
              variant="ghost"
              disabled={busy}
              onPress={() =>
                void step(async () => {
                  const out = await discardLeague(appLeagueDeps().api, pending);
                  if (out.ok) router.replace(RUN_HOME as Href);
                  return out.ok ? { state: "failed", message: out.said, field: null } : { ...pending, message: out.message };
                })
              }
            >
              <Text>Discard it</Text>
            </Button>
          </CardFooter>
        </Card>
      </Screen>
    );
  }
  return (
    <Screen>
      <View className="gap-1">
        <Text variant="h1">Make a league</Text>
        <Text variant="muted">Name it now. Seasons, divisions and the hall come next.</Text>
      </View>
      <Card>
        <CardContent className="gap-3 pt-2">
          <Field label="League name" value={name} onChangeText={setName} maxLength={LIMITS.nameMax} placeholder="Tuesday Night 8-Ball" error={made?.state === "failed" && made.field === "name" ? made.message : null} />
          <Said text={made?.state === "failed" && made.field !== "name" ? made.message : null} tone="error" />
        </CardContent>
        <CardFooter>
          <Button disabled={busy || !name.trim()} aria-busy={busy} onPress={() => void step(() => makeLeague(deps, name))}>
            <Text>{busy ? "Making the league" : "Make the league"}</Text>
          </Button>
        </CardFooter>
      </Card>
    </Screen>
  );
}
