import { router } from "expo-router";
import { useMemo, useState } from "react";
import { ActivityIndicator, Platform, Share, View } from "react-native";
import { CheckRow, Field, LinkRow, openPage, StatusLine } from "@/components/account/parts";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { DELETE_CONFIRMATION } from "@runout/domain/accounts";
import {
  ACCOUNT_SECTIONS,
  accountFacts,
  canDelete,
  deleteMyAccount,
  downloadMyData,
  finishProfile,
  ME_ROUTES,
  meView,
  type AccountSection,
  type FormProblem,
  type Saver,
} from "@/lib/account";
import { accountPageUrl } from "@/lib/account-auth";
import { signOut } from "@/lib/auth-steps";
import { accountDeps, useAccount } from "@/lib/use-account";

type Note = { ok: boolean; message: string } | null;

/** The save or share sheet for Download my data: the share sheet on a phone, a file download on the web build. */
const saveExport: Saver = async (fileName, json) => {
  if (Platform.OS === "web") {
    const doc = globalThis.document;
    if (!doc) return "cancelled";
    const a = doc.createElement("a");
    a.href = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(a.href);
    return "saved";
  }
  const r = await Share.share({ title: fileName, message: json });
  return r.action === Share.sharedAction ? "shared" : "cancelled";
};

// /account (PH7): what Runout holds (the same as the web account page), Download my data,
// Sign out, Sign out on every device, and Delete my account with the typed confirm words.
// Two taps from Me (Apple 5.1.1(v)). A signed-in person with no account yet finishes it here.
export default function AccountScreen() {
  const { state, reload } = useAccount();
  const deps = useMemo(() => accountDeps(), []);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const [confirm, setConfirm] = useState("");
  const [deleteNote, setDeleteNote] = useState<{ message: string; field: "confirm" | null } | null>(null);

  const run = async (fn: () => Promise<Note>) => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    const r = await fn();
    setBusy(false);
    setNote(r);
  };

  const out = (everywhere: boolean) =>
    run(async () => {
      if (!deps.auth) return null;
      const r = await signOut(deps.auth, everywhere);
      if (r.ok) router.replace("/me");
      return r;
    });

  const remove = async () => {
    if (busy) return;
    setBusy(true);
    setDeleteNote(null);
    const r = await deleteMyAccount(deps, confirm);
    setBusy(false);
    if (r.ok) {
      setConfirm("");
      setNote({ ok: true, message: r.message });
      router.replace("/me");
      return;
    }
    setDeleteNote({ message: r.message, field: r.field });
  };

  if (state.kind !== "ready") {
    const view = meView(state);
    return (
      <Screen>
        <Text variant="h1">Your account</Text>
        {state.kind === "new" ? (
          <FinishProfile email={state.email} onDone={() => void reload()} />
        ) : (
          <Card className="pb-0">
            <CardHeader>
              {view.detail ? <CardDescription>{view.detail}</CardDescription> : null}
              {state.kind === "loading" ? <ActivityIndicator accessibilityLabel="Loading your account" /> : null}
            </CardHeader>
            {state.kind === "error" ? (
              <View className="px-4">
                <Button variant="outline" onPress={() => void reload()}>
                  <Text>Try again</Text>
                </Button>
              </View>
            ) : null}
            <View>
              {view.links
                .filter((l) => l.href !== ME_ROUTES.account)
                .map((l) => (
                  <LinkRow key={l.href} label={l.label} href={l.href} />
                ))}
            </View>
          </Card>
        )}
      </Screen>
    );
  }

  const { account, email } = state;
  const sections: Record<AccountSection, React.ReactNode> = {
    devices: (
      <Card key="devices" className="pb-0">
        <CardHeader>
          <CardTitle>Your events on other devices</CardTitle>
          <CardDescription>New phone? Get back the events and teams you made while signed in.</CardDescription>
        </CardHeader>
        <LinkRow label="Get my events back" href="/account/devices" />
      </Card>
    ),
    facts: (
      <Card key="facts">
        <CardHeader>
          <CardTitle>What Runout keeps about you</CardTitle>
          <CardDescription>The same as your account page on the web.</CardDescription>
        </CardHeader>
        <CardContent className="gap-3">
          {accountFacts(email, account).map((f) => (
            <View key={f.label} className="gap-0.5">
              <Text variant="caption">{f.label}</Text>
              <Text>{f.value}</Text>
            </View>
          ))}
          {account.needsConsent ? (
            <View className="gap-2">
              <Text role="alert">The terms or privacy notice changed. Read them and agree on your web account page to keep using your account.</Text>
              <Button variant="outline" onPress={() => void openPage(accountPageUrl("account"))}>
                <Text>Open my web account page</Text>
              </Button>
            </View>
          ) : null}
        </CardContent>
      </Card>
    ),
    download: (
      <Card key="download">
        <CardHeader>
          <CardTitle>Your data</CardTitle>
          <CardDescription>Everything Runout keeps about you, as a file you can keep or send.</CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="outline" disabled={busy} onPress={() => void run(() => downloadMyData(deps.api, saveExport))}>
            <Text>Download my data</Text>
          </Button>
        </CardContent>
      </Card>
    ),
    "sign-out": (
      <Card key="sign-out">
        <CardHeader>
          <CardTitle>Signing in</CardTitle>
        </CardHeader>
        <CardContent className="gap-3">
          <Button variant="outline" disabled={busy || !deps.auth} onPress={() => void out(false)}>
            <Text>Sign out</Text>
          </Button>
        </CardContent>
      </Card>
    ),
    "sign-out-everywhere": (
      <Card key="sign-out-everywhere">
        <CardHeader>
          <CardTitle>Lost a phone?</CardTitle>
          <CardDescription>Signs you out here, on the web and on every other device.</CardDescription>
        </CardHeader>
        <CardContent className="gap-3">
          <Button variant="outline" disabled={busy || !deps.auth} onPress={() => void out(true)}>
            <Text>Sign out on every device</Text>
          </Button>
          <Button variant="link" size="sm" className="self-start px-0" onPress={() => router.push(ME_ROUTES.forgot)}>
            <Text>Change your password</Text>
          </Button>
        </CardContent>
      </Card>
    ),
    delete: (
      <Card key="delete">
        <CardHeader>
          <CardTitle>Delete your account</CardTitle>
          <CardDescription>
            This removes your account, your sign-in and your consent history now. Sign-ups you made stay with their events, unlinked, so directors keep their results.
            Venue memberships you pay for stop now, and the time already paid isn&apos;t refunded. It can&apos;t be undone.
          </CardDescription>
        </CardHeader>
        <CardContent className="gap-3">
          <Field
            label={`Type "${DELETE_CONFIRMATION}" to confirm`}
            value={confirm}
            onChangeText={(v) => {
              setConfirm(v);
              setDeleteNote(null);
            }}
            problem={deleteNote?.field === "confirm" ? deleteNote.message : null}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Button variant="destructive" disabled={busy || !canDelete(confirm)} onPress={() => void remove()}>
            <Text>{busy ? "Deleting" : "Delete my account"}</Text>
          </Button>
          <StatusLine step={deleteNote && deleteNote.field !== "confirm" ? { ok: false, message: deleteNote.message } : null} />
        </CardContent>
      </Card>
    ),
  };

  return (
    <Screen>
      <Text variant="h1">{account.displayName}</Text>
      <StatusLine step={note} />
      {ACCOUNT_SECTIONS.map((s) => sections[s])}
    </Screen>
  );
}

/** Signed in, but no Runout account yet: the name and the person's own ticks. */
function FinishProfile({ email, onDone }: { email: string; onDone: () => void }) {
  const deps = useMemo(() => accountDeps(), []);
  const [displayName, setDisplayName] = useState("");
  const [terms, setTerms] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ message: string; field: FormProblem["field"] } | null>(null);
  const send = async () => {
    if (busy) return;
    setBusy(true);
    const r = await finishProfile(deps, { displayName, terms, privacy, marketing });
    setBusy(false);
    if (r.ok) onDone();
    else setProblem({ message: r.message, field: r.field });
  };
  const at = (field: FormProblem["field"]) => (problem?.field === field ? problem.message : null);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Finish your account</CardTitle>
        <CardDescription>Signed in as {email}. Add the name people know you by and agree to the terms.</CardDescription>
      </CardHeader>
      <CardContent className="gap-4">
        <Field label="Your name" value={displayName} onChangeText={setDisplayName} problem={at("displayName")} autoComplete="name" autoCapitalize="words" />
        <CheckRow checked={terms} onChange={setTerms} problem={at("terms")}>
          <Text>I agree to the terms of use</Text>
        </CheckRow>
        <CheckRow checked={privacy} onChange={setPrivacy} problem={at("privacy")}>
          <Text>I agree to the privacy notice</Text>
        </CheckRow>
        <CheckRow checked={marketing} onChange={setMarketing}>
          <Text>Email me about new events and features (optional)</Text>
        </CheckRow>
        <View className="flex-row flex-wrap gap-x-4">
          <Button variant="link" size="sm" className="px-0" onPress={() => void openPage(accountPageUrl("terms"))}>
            <Text>Read the terms</Text>
          </Button>
          <Button variant="link" size="sm" className="px-0" onPress={() => void openPage(accountPageUrl("privacy"))}>
            <Text>Read the privacy notice</Text>
          </Button>
        </View>
        <Button onPress={() => void send()} disabled={busy || !terms || !privacy || !displayName.trim()}>
          <Text>{busy ? "Saving" : "Finish my account"}</Text>
        </Button>
        <StatusLine step={problem && problem.field === null ? { ok: false, message: problem.message } : null} />
      </CardContent>
    </Card>
  );
}
