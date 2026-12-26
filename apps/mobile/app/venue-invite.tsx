// /venue-invite#<token>: a venue invite, opened from the link a venue's owner shared (the app
// claims the web address, so the link opens here when the app is installed). The token is in
// the link's fragment, which Expo Router never puts in route params, so this reads the whole
// opened address with expo-linking, as the league team invite does. Signed out (or with an
// unfinished account) the invite waits on this phone for a day; once signed in it shows the
// venue and role, and Join puts the person on its staff. Steps: lib/hall-tools/invite.ts.
import * as Linking from "expo-linking";
import { router } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { ROLE_HELP, ROLE_LABELS } from "@runout/domain/venue-access";
import { Field } from "@/components/account/parts";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { ME_ROUTES } from "@/lib/account";
import { api } from "@/lib/api";
import { authClient } from "@/lib/auth";
import { deviceStore } from "@/lib/device-store";
import { HALL_ROUTES } from "@/lib/hall-tools/common";
import { createInvite, INVITE_START, inviteTokenFrom, type InviteState } from "@/lib/hall-tools/invite";
import { useAccount } from "@/lib/use-account";

export default function VenueInviteScreen() {
  const opened = Linking.useLinkingURL();
  const { state: account } = useAccount();
  const [state, setState] = useState<InviteState>(INVITE_START);
  const [act] = useState(() => createInvite({ api, now: Date.now, signInOn: authClient() !== null, store: deviceStore() }, setState));
  const [pasted, setPasted] = useState("");
  // The opened address's token, read once per address; the cached deep link is cleared after.
  const fromLink = useMemo(() => {
    const token = opened ? inviteTokenFrom(opened) : null;
    if (token) Linking.clearInitialURL();
    return token;
  }, [opened]);
  const ready = account.kind === "ready";
  const who = ready ? account.account.userId : null;
  const whoNow = useRef<string | null>(who);
  useEffect(() => {
    whoNow.current = who;
  }, [who]);

  // The link's token (or the one waiting here) first, then the read when someone is signed in.
  useEffect(() => {
    void (async () => {
      await act.open(fromLink);
      if (whoNow.current !== null) await act.read();
    })();
  }, [act, fromLink]);

  // Someone else signed in (or out): drop any answer for the last person, and read for this one.
  useEffect(() => {
    void (async () => {
      await act.reset();
      if (who !== null) await act.read();
    })();
  }, [act, who]);

  const { view, busy, problem } = state;
  const title = view.kind === "joined" ? `You're on the staff at ${view.venueName}` : view.kind === "open" ? `Join ${view.venueName}` : "Venue invite";

  return (
    <Screen>
      <Text variant="h1">{title}</Text>

      {view.kind === "none" ? (
        <Card>
          <CardHeader>
            <CardTitle>Open your invite</CardTitle>
            <CardDescription>Tap the invite link the venue sent you, or paste it here.</CardDescription>
          </CardHeader>
          <CardContent className="gap-3">
            <Field label="Invite link" value={pasted} onChangeText={setPasted} autoCapitalize="none" autoCorrect={false} problem={problem?.field === "link" ? problem.message : null} />
            <Button
              className="self-start"
              disabled={!pasted.trim()}
              onPress={async () => {
                if (await act.paste(pasted)) {
                  setPasted("");
                  if (ready) await act.read();
                }
              }}
            >
              <Text>Open invite</Text>
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {view.kind !== "none" && view.kind !== "joined" && account.kind === "signed-out" ? (
        <Card>
          <CardHeader>
            <CardTitle>Sign in to join</CardTitle>
            <CardDescription>
              Sign in or make an account with the email the invite was sent to. The invite waits on this phone for a day: come back here, or to Me, after.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex-row flex-wrap gap-2">
            <Button onPress={() => router.push(ME_ROUTES.signIn as never)}>
              <Text>Sign in</Text>
            </Button>
            <Button variant="outline" onPress={() => router.push(ME_ROUTES.signUp as never)}>
              <Text>Make an account</Text>
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {view.kind !== "none" && view.kind !== "joined" && account.kind === "new" ? (
        <Card>
          <CardHeader>
            <CardTitle>Finish your account first</CardTitle>
            <CardDescription>The invite waits on this phone.</CardDescription>
          </CardHeader>
          <CardContent>
            <Button className="self-start" onPress={() => router.push(ME_ROUTES.account as never)}>
              <Text>Finish your account</Text>
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {account.kind === "off" ? <Text variant="muted">This version of the app can&apos;t sign in, so invites can&apos;t be used here.</Text> : null}
      {account.kind === "error" ? <Text role="alert">{account.message}</Text> : null}

      {ready && (view.kind === "reading" || view.kind === "waiting") ? <Text variant="muted">Checking the invite</Text> : null}

      {view.kind === "open" ? (
        <Card>
          <CardHeader>
            <CardTitle>
              {view.venueName} invited you to join as {ROLE_LABELS[view.role].toLowerCase()}
            </CardTitle>
            <CardDescription>{ROLE_HELP[view.role]}.</CardDescription>
          </CardHeader>
          <CardContent className="gap-3">
            {problem ? <Text role="alert">{problem.message}</Text> : null}
            <Button className="self-start" disabled={busy} onPress={() => void act.accept()}>
              <Text>{busy ? "Joining" : `Join ${view.venueName}`}</Text>
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {view.kind === "refused" ? (
        <Card className="border-destructive">
          <CardContent className="gap-2">
            <Text role="alert">{view.message}</Text>
            {view.state === "wrong-email" && ready ? <Text variant="muted">You&apos;re signed in as {account.email}.</Text> : null}
          </CardContent>
        </Card>
      ) : null}

      {view.kind === "error" ? (
        <Card className="border-destructive">
          <CardContent className="gap-3">
            <Text role="alert">{view.message}</Text>
            <Button variant="outline" className="self-start" onPress={() => void act.read()}>
              <Text>Try again</Text>
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {view.kind === "joined" ? (
        <Card className="border-status-ok">
          <CardContent className="gap-3">
            <Text role="status">
              You joined as {ROLE_LABELS[view.role].toLowerCase()}. {ROLE_HELP[view.role]}.
            </Text>
            <Button className="self-start" onPress={() => router.replace(HALL_ROUTES.venue(view.venueId) as never)}>
              <Text>See the staff</Text>
            </Button>
          </CardContent>
        </Card>
      ) : null}
    </Screen>
  );
}
