import { router } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Platform, Share, View } from "react-native";
import { CheckRow, Field, LinkRow, openPage, StatusLine } from "@/components/account/parts";
import { SignInEmail } from "@/components/account/sign-in-email";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import type { AccountReply, DeletionCheckReply } from "@runout/api/account-contract";
import type { AccountCall } from "@runout/api/account-client";
import { deleteGate, mayDelete } from "@runout/api/account-delete";
import { HALL_ROUTES } from "@/lib/hall-tools/common";
import { consentAsks, consentButton, consentVersionLines, signupVersionLines, type SignupShown } from "@runout/api/account-consent";
import { DELETE_CONFIRMATION } from "@runout/domain/accounts";
import {
  ACCOUNT_SECTIONS,
  agreeToChanges,
  canDelete,
  canRename,
  changedDocuments,
  changedHeading,
  CONSENT_INTRO,
  consentNote,
  deleteMyAccount,
  readDeletionCheck,
  downloadMyData,
  finishProfile,
  ME_ROUTES,
  meView,
  oneAtATime,
  renameAccount,
  screenFacts,
  tapMarketing,
  unlinkAndForget,
  unlinkQuestion,
  wantsMarketing,
  signOutHere,
  type AccountSection,
  type EditResult,
  type FormProblem,
  type Saver,
} from "@/lib/account";
import { accountPageUrl } from "@/lib/account-auth";
import { accountDeps, useAccount } from "@/lib/use-account";
import { forgetUnlinked } from "@/lib/use-link-signups";
import { claimPastResults } from "@/lib/claim";
import { CLAIM_INTRO } from "@runout/domain/claims";
import { Input } from "@/components/ui/input";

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

// /account (PH7): change your name, unlink a player record (with a confirm step), marketing
// emails on or off, what Runout holds (the same as the web account page), the sign-in email
// and changing it (components/account/sign-in-email.tsx), Download my data,
// Sign out, Sign out on every device, and Delete my account with the typed confirm words.
// Two taps from Me (Apple 5.1.1(v)). A signed-in person with no account yet finishes it here.
export default function AccountScreen() {
  const { state, reload, applyEdit } = useAccount();
  const deps = useMemo(() => accountDeps(), []);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const [confirm, setConfirm] = useState("");
  const [deleteNote, setDeleteNote] = useState<{ message: string; field: "confirm" | null } | null>(null);
  // What the delete waits on (decision 0053): read once the account is ready, again after a refused delete.
  const [deleteCheck, setDeleteCheck] = useState<AccountCall<DeletionCheckReply> | null>(null);
  const ready = state.kind === "ready";
  useEffect(() => {
    if (!ready) return;
    let live = true;
    void readDeletionCheck(deps).then((a) => live && setDeleteCheck(a));
    return () => {
      live = false;
    };
  }, [ready, deps]);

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
      const r = await signOutHere(deps, everywhere);
      if (r?.ok) router.replace("/me");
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
    if (r.field === null) setDeleteCheck(await readDeletionCheck(deps));
  };

  if (state.kind !== "ready") {
    const view = meView(state);
    return (
      <Screen>
        <Text variant="h1">Your account</Text>
        {state.kind === "new" ? (
          <FinishProfile key={state.email} email={state.email} versions={state.versions} displayName={state.displayName} note={state.note} onDone={() => void reload()} />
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
  const gate = deleteGate(deleteCheck);
  const sections: Record<AccountSection, React.ReactNode> = {
    name: <NameCard key="name" account={account} onDone={applyEdit} />,
    players: <PlayersCard key="players" account={account} onDone={applyEdit} />,
    emails: <EmailsCard key="emails" account={account} onDone={applyEdit} />,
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
          {screenFacts(email, account).map((f) => (
            <View key={f.label} className="gap-0.5">
              <Text variant="caption">{f.label}</Text>
              <Text>{f.value}</Text>
            </View>
          ))}
        </CardContent>
      </Card>
    ),
    email: <SignInEmail key="email" userId={account.userId} />,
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
          {gate.kind === "waits" ? (
            <View className="gap-3 rounded-control border border-status-caution px-3 py-3" role="group" aria-label={gate.heading}>
              <Text variant="h3" className="text-status-caution">
                {gate.heading}
              </Text>
              {gate.halls.map((h) => (
                <View key={h.venueId} className="gap-2">
                  <Text variant="small">{h.advice}</Text>
                  <Button size="sm" variant="outline" className="self-start" onPress={() => router.push(HALL_ROUTES.venue(h.venueId) as never)}>
                    <Text>{h.removable ? `Hand on or delete ${h.name}` : `Hand on ${h.name}`}</Text>
                  </Button>
                </View>
              ))}
            </View>
          ) : null}
          {gate.kind === "unknown" ? <Text variant="muted">{gate.message}</Text> : null}
          <Field
            editable={mayDelete(gate)}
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
          <Button variant="destructive" disabled={busy || !canDelete(confirm) || !mayDelete(gate)} onPress={() => void remove()}>
            <Text>{busy ? "Deleting" : gate.kind === "checking" ? "Checking your venues" : "Delete my account"}</Text>
          </Button>
          <StatusLine step={deleteNote && deleteNote.field !== "confirm" ? { ok: false, message: deleteNote.message } : null} />
        </CardContent>
      </Card>
    ),
  };

  return (
    <Screen>
      <Text variant="h1">{account.displayName}</Text>
      {account.needsConsent ? (
        <ConsentCard
          account={account}
          onDone={(r) => {
            applyEdit(r);
            const thanks = consentNote(r);
            if (thanks) setNote(thanks);
          }}
        />
      ) : null}
      <StatusLine step={note} />
      {ACCOUNT_SECTIONS.map((s) => sections[s])}
    </Screen>
  );
}

/** Signed in, but no Runout account yet: the name and the person's own ticks. */
type FinishProps = { email: string; versions: SignupShown; displayName?: string; note?: string; onDone: () => void };

/** Name and ticks, each box with the version it agrees to; a version that changed meanwhile comes back new and unticked (finishProfile). */
function FinishProfile({ email, versions, displayName: named, note, onDone }: FinishProps) {
  const deps = useMemo(() => accountDeps(), []);
  const [displayName, setDisplayName] = useState(named ?? "");
  const [terms, setTerms] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [shown, setShown] = useState<SignupShown>(versions);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ message: string; field: FormProblem["field"] } | null>(note ? { message: note, field: null } : null);
  const [termsLine, privacyLine] = signupVersionLines(shown);
  const send = async () => {
    if (busy) return;
    setBusy(true);
    const r = await finishProfile(deps, { displayName, terms, privacy, marketing, shown });
    setBusy(false);
    if (r.ok) return onDone();
    if (r.changed) {
      setShown(r.changed.shown);
      setTerms(r.changed.terms);
      setPrivacy(r.changed.privacy);
    }
    setProblem({ message: r.message, field: r.field });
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
        <Text variant="muted">{termsLine}</Text>
        <CheckRow checked={privacy} onChange={setPrivacy} problem={at("privacy")}>
          <Text>I agree to the privacy notice</Text>
        </CheckRow>
        <Text variant="muted">{privacyLine}</Text>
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

type EditProps = { account: AccountReply; onDone: (r: EditResult) => void };

/** One edit at a time per card, with its own status line. */
function useEdit(onDone: (r: EditResult) => void) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<EditResult | null>(null);
  // The guard is a closure, not busy: two fast taps land before a re-render, and the second must send nothing.
  const [once] = useState(oneAtATime);
  const run = async (fn: () => Promise<EditResult>) => {
    setBusy(true);
    setResult(null);
    let r: EditResult;
    try {
      r = await fn();
    } catch {
      r = { ok: false, message: "Something went wrong, so nothing changed. Try again in a moment.", field: null, code: "bad-reply" };
    }
    setBusy(false);
    setResult(r);
    onDone(r);
    return r;
  };
  const edit = (fn: () => Promise<EditResult>) => once(() => run(fn));
  return { busy, result, edit, clear: () => setResult(null) };
}

/**
 * The terms or privacy notice changed: read them in the app and agree here, on the web's route and
 * records (agreeToChanges), naming the version the card shows. Shown only while the server says
 * needsConsent, as the web's banner is. A newer version deployed meanwhile: the server refuses, the
 * screen reads the account again (reloadsAfter) and the card shows the new version.
 * Until they agree everything else works as before, as on the web.
 */
function ConsentCard({ account, onDone }: EditProps) {
  const deps = useMemo(() => accountDeps(), []);
  const asks = consentAsks(account);
  const changed = changedDocuments(account);
  const { busy, result, edit } = useEdit(onDone);
  return (
    <Card className="border-primary" role="alert">
      <CardHeader>
        <CardTitle>{changedHeading(account)}</CardTitle>
        <CardDescription>{CONSENT_INTRO}</CardDescription>
      </CardHeader>
      <CardContent className="gap-3">
        {consentVersionLines(asks).map((line) => (
          <Text key={line} variant="caption">
            {line}
          </Text>
        ))}
        <View className="flex-row flex-wrap gap-x-4">
          {changed.includes("terms") ? (
            <Button variant="link" size="sm" className="px-0" onPress={() => void openPage(accountPageUrl("terms"))}>
              <Text>Read the terms</Text>
            </Button>
          ) : null}
          {changed.includes("privacy") ? (
            <Button variant="link" size="sm" className="px-0" onPress={() => void openPage(accountPageUrl("privacy"))}>
              <Text>Read the privacy notice</Text>
            </Button>
          ) : null}
        </View>
        <Button disabled={busy} onPress={() => void edit(() => agreeToChanges(deps.api, account))}>
          <Text>{busy ? "Saving" : consentButton(asks)}</Text>
        </Button>
        <StatusLine step={result ? { ok: result.ok, message: result.message } : null} />
      </CardContent>
    </Card>
  );
}

/** Your name: the name directors and other players see. */
function NameCard({ account, onDone }: EditProps) {
  const deps = useMemo(() => accountDeps(), []);
  const [name, setName] = useState(account.displayName);
  // A new name from the server (this phone's save or a reload after another device's) replaces what's typed.
  const [shown, setShown] = useState(account.displayName);
  if (shown !== account.displayName) {
    setShown(account.displayName);
    setName(account.displayName);
  }
  const { busy, result, edit, clear } = useEdit(onDone);
  const problem = result && !result.ok && result.field === "displayName" ? result.message : null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Your name</CardTitle>
        <CardDescription>The name directors and other players see on your account.</CardDescription>
      </CardHeader>
      <CardContent className="gap-3">
        <Field
          label="Name"
          value={name}
          onChangeText={(v) => {
            setName(v);
            clear();
          }}
          problem={problem}
          autoComplete="name"
          autoCapitalize="words"
          editable={!busy}
        />
        <Button disabled={busy || !canRename(account.displayName, name)} onPress={() => void edit(() => renameAccount(deps.api, account.displayName, name))}>
          <Text>{busy ? "Saving" : "Save name"}</Text>
        </Button>
        <StatusLine step={result && !problem ? { ok: result.ok, message: result.message } : null} />
      </CardContent>
    </Card>
  );
}

/** The player records linked to the account, each with Unlink and a confirm step. */
function PlayersCard({ account, onDone }: EditProps) {
  const deps = useMemo(() => accountDeps(), []);
  const [asking, setAsking] = useState<string | null>(null);
  const { busy, result, edit } = useEdit(onDone);
  const unlink = async (player: AccountReply["players"][number]) => {
    const r = await edit(() => unlinkAndForget(deps.api, account.userId, player, forgetUnlinked));
    if (r) setAsking(null);
  };
  const [code, setCode] = useState("");
  const claim = async () => {
    const r = await edit(() => claimPastResults(deps.api, code));
    if (r?.ok) setCode("");
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Your player records</CardTitle>
        <CardDescription>
          {account.players.length === 0
            ? "None linked yet. Sign-ups you made on this phone can be linked from My sign-ups, and a night you played as a walk-in can be claimed below."
            : "Sign-ups linked to your account, so your results follow you."}
        </CardDescription>
      </CardHeader>
      <CardContent className="gap-3">
        {account.players.map((p) => {
          const q = unlinkQuestion(p);
          return asking === p.playerId ? (
            <View key={p.playerId} className="gap-2 rounded-control border border-destructive p-3" role="alert">
              <Text variant="h3">{q.title}</Text>
              <Text variant="muted">{q.detail}</Text>
              <View className="flex-row gap-2">
                <Button variant="destructive" className="flex-1" disabled={busy} onPress={() => void unlink(p)}>
                  <Text>{busy ? "Unlinking" : q.confirm}</Text>
                </Button>
                <Button variant="outline" className="flex-1" disabled={busy} onPress={() => setAsking(null)}>
                  <Text>Keep it</Text>
                </Button>
              </View>
            </View>
          ) : (
            <View key={p.playerId} className="min-h-11 flex-row items-center justify-between gap-3">
              <Text className="flex-1">{p.name}</Text>
              <Button variant="outline" size="sm" disabled={busy || asking !== null} onPress={() => setAsking(p.playerId)} accessibilityLabel={`Unlink ${p.name}`}>
                <Text>Unlink</Text>
              </Button>
            </View>
          );
        })}
        <View className="gap-2 border-t border-border pt-3">
          <Text variant="h3">Claim past results</Text>
          <Text variant="muted">{CLAIM_INTRO}</Text>
          <Input
            value={code}
            onChangeText={setCode}
            placeholder="ABCD-EFGH"
            autoCapitalize="characters"
            autoCorrect={false}
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            maxLength={12}
            accessibilityLabel="Claim code"
            className="tracking-widest"
            onSubmitEditing={() => void claim()}
          />
          <Button disabled={busy || code.trim() === "" || asking !== null} onPress={() => void claim()}>
            <Text>{busy ? "Claiming" : "Claim"}</Text>
          </Button>
        </View>
        <StatusLine step={result ? { ok: result.ok, message: result.message } : null} />
      </CardContent>
    </Card>
  );
}

/** Marketing emails on or off, showing what the account has now. Only records the choice. */
function EmailsCard({ account, onDone }: EditProps) {
  const deps = useMemo(() => accountDeps(), []);
  const on = wantsMarketing(account);
  const { busy, result, edit } = useEdit(onDone);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Emails from Runout</CardTitle>
        <CardDescription>Sign-in and account emails always come. This is only for news.</CardDescription>
      </CardHeader>
      <CardContent className="gap-3">
        <CheckRow checked={on} disabled={busy} onChange={() => void edit(() => tapMarketing(deps.api, account))}>
          <Text>Email me about new events and features</Text>
          <Text variant="caption">{busy ? "Saving" : on ? "On" : "Off"}</Text>
        </CheckRow>
        <StatusLine step={result ? { ok: result.ok, message: result.message } : null} />
      </CardContent>
    </Card>
  );
}
