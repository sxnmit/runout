import * as Linking from "expo-linking";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Platform } from "react-native";
import { BackButton, Field, StatusLine } from "@/components/account/parts";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { ME_ROUTES } from "@/lib/account";
import { openAuthLink, readAuthLink, setNewPassword } from "@/lib/account-auth";
import type { Step } from "@/lib/auth-steps";
import { accountAuth } from "@/lib/use-account";

type Phase = { kind: "opening" } | { kind: "ready" } | { kind: "failed"; message: string } | { kind: "done"; message: string };

// /account/reset (PH7): the reset email's link opens here when the app is installed (a
// claimed link, lib/links.ts). The link signs the phone in (openAuthLink), then the person
// types a new password twice. On the web build supabase-js reads the link itself.
export default function ResetScreen() {
  const auth = accountAuth();
  const url = Linking.useLinkingURL();
  const [phase, setPhase] = useState<Phase>({ kind: "opening" });
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<Step | null>(null);
  const opened = useRef<string | null>(null);

  useEffect(() => {
    if (!auth) return;
    const link = Platform.OS === "web" ? (globalThis.location?.href ?? null) : url;
    // Each link is used once, even if the screen draws again.
    if (opened.current !== null && opened.current === (link ?? "")) return;
    opened.current = link ?? "";
    let stopped = false;
    void (async () => {
      const read = link ? readAuthLink(link) : { kind: "none" as const };
      let next: Phase;
      if (Platform.OS !== "web" && read.kind !== "none") {
        const r = await openAuthLink(auth, link as string);
        next = r.ok ? { kind: "ready" } : { kind: "failed", message: r.message };
      } else if (read.kind === "error") {
        next = { kind: "failed", message: read.message };
      } else {
        // The web build's client took the session from the address already, or the phone is
        // signed in from an earlier open of this link.
        const { data } = await auth.getSession().catch(() => ({ data: { session: null } }));
        next = data.session ? { kind: "ready" } : { kind: "failed", message: "This link can't sign you in. Ask for a new one." };
      }
      if (!stopped) setPhase(next);
    })();
    return () => {
      stopped = true;
    };
  }, [auth, url]);

  const save = async () => {
    if (!auth || busy) return;
    setBusy(true);
    const r = await setNewPassword(auth, { password, again });
    setBusy(false);
    setStep(r);
    if (r.ok) {
      setPassword("");
      setAgain("");
      setPhase({ kind: "done", message: r.message });
    }
  };

  return (
    <Screen>
      <BackButton />
      <Text variant="h1">Choose a new password</Text>
      <Card>
        {!auth ? (
          <CardHeader>
            <CardDescription>Sign-in isn&apos;t set up in this version of the app.</CardDescription>
          </CardHeader>
        ) : phase.kind === "opening" ? (
          <CardHeader>
            <CardDescription>Opening your link</CardDescription>
            <ActivityIndicator accessibilityLabel="Opening your link" />
          </CardHeader>
        ) : phase.kind === "failed" ? (
          <>
            <CardHeader>
              <CardTitle>That link didn&apos;t work</CardTitle>
              <CardDescription role="alert">{phase.message}</CardDescription>
            </CardHeader>
            <CardContent>
              <Button onPress={() => router.replace(ME_ROUTES.forgot)}>
                <Text>Ask for a new link</Text>
              </Button>
            </CardContent>
          </>
        ) : phase.kind === "done" ? (
          <>
            <CardHeader>
              <CardDescription role="status">{phase.message}</CardDescription>
            </CardHeader>
            <CardContent>
              <Button onPress={() => router.replace("/me")}>
                <Text>Done</Text>
              </Button>
            </CardContent>
          </>
        ) : (
          <CardContent className="gap-4">
            <Field
              label="New password"
              hint="At least 10 characters."
              value={password}
              onChangeText={setPassword}
              problem={step && !step.ok && step.field === "password" ? step.message : null}
              secureTextEntry
              autoComplete="new-password"
              textContentType="newPassword"
              autoCapitalize="none"
            />
            <Field
              label="Type it again"
              value={again}
              onChangeText={setAgain}
              secureTextEntry
              autoComplete="new-password"
              textContentType="newPassword"
              autoCapitalize="none"
              onSubmitEditing={() => void save()}
            />
            <Button onPress={() => void save()} disabled={busy || !password || !again}>
              <Text>{busy ? "Saving" : "Save the new password"}</Text>
            </Button>
            <StatusLine step={step && !step.ok && step.field !== "password" ? step : null} />
          </CardContent>
        )}
      </Card>
    </Screen>
  );
}
