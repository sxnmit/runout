// The Account screen's "Sign-in email" card (decision 0042), the same as the web account
// page's: the address you sign in with, a field to change it, and a change waiting for its
// confirm link with a way to cancel it. Supabase Auth sends the link and swaps the address
// only once it's opened; the card says so plainly. EmailCard draws a state and calls back,
// so tests press its buttons; SignInEmail holds the state and runs the shared steps
// (lib/sign-in-email.ts), reading again whenever the app comes back to the front.
import { useEffect, useRef, useState } from "react";
import { AppState, View } from "react-native";
import { cancelEmail, loadEmail, NOTHING_CHANGES_YET, sendEmailChange, waitingFor, type EmailSaid, type EmailStep, type EmailView } from "@runout/domain/email-change";
import { Field, StatusLine } from "@/components/account/parts";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { api } from "@/lib/api";
import { deviceStore } from "@/lib/device-store";
import { phoneEmailDeps } from "@/lib/sign-in-email";

export type EmailCardProps = {
  /** Null while the first read is under way or failed. */
  view: EmailView | null;
  /** Why the first read failed, or null. */
  failed: string | null;
  said: EmailSaid | null;
  busy: boolean;
  typed: string;
  onType: (value: string) => void;
  onSend: () => void;
  onCancel: () => void;
  onRetry: () => void;
};

export function EmailCard({ view, failed, said, busy, typed, onType, onSend, onCancel, onRetry }: EmailCardProps) {
  const fieldProblem = said && !said.ok && said.field === "email" ? said.message : null;
  const line = said && !(said.field === "email" && !said.ok) ? { ok: said.ok, message: said.message } : null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Sign-in email</CardTitle>
        {view ? <CardDescription>You sign in with {view.email}.</CardDescription> : null}
      </CardHeader>
      <CardContent className="gap-3">
        {failed ? (
          <>
            <StatusLine step={{ ok: false, message: failed }} />
            <Button variant="outline" onPress={onRetry}>
              <Text>Try again</Text>
            </Button>
          </>
        ) : !view ? (
          <Text variant="muted">Loading</Text>
        ) : view.pending ? (
          <View className="gap-2">
            <Text role="status">{waitingFor(view.pending.email, view.pending.sentAt)}</Text>
            <Text variant="muted">{NOTHING_CHANGES_YET}</Text>
            <Button variant="outline" disabled={busy} onPress={onCancel}>
              <Text>Cancel this change</Text>
            </Button>
          </View>
        ) : (
          <View className="gap-3">
            <Field
              label="New email"
              value={typed}
              onChangeText={onType}
              problem={fieldProblem}
              hint="We send a confirm link to the new address. Nothing changes until you open it."
              keyboardType="email-address"
              autoComplete="email"
              autoCapitalize="none"
              autoCorrect={false}
              onSubmitEditing={onSend}
            />
            <Button disabled={busy || !typed.trim()} onPress={onSend}>
              <Text>{busy ? "Sending" : "Send confirm link"}</Text>
            </Button>
          </View>
        )}
        <StatusLine step={line} />
      </CardContent>
    </Card>
  );
}

export function SignInEmail({ userId }: { userId: string }) {
  const [view, setView] = useState<EmailView | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [said, setSaid] = useState<EmailSaid | null>(null);
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState("");
  // One step at a time, even on a quick double tap (read only in handlers).
  const running = useRef(false);

  const take = (step: EmailStep, first: boolean) => {
    if (step.ok) {
      setView(step.view);
      setFailed(null);
    } else if (first) setFailed(step.said.message);
    setSaid(step.ok ? step.said : first ? null : step.said);
    return step;
  };

  const run = async (fn: () => Promise<EmailStep>, first = false) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      const step = take(await fn(), first);
      if (step.ok && !first) setTyped("");
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  useEffect(() => {
    let stopped = false;
    const read = (first: boolean) =>
      void loadEmail(phoneEmailDeps(api, userId, deviceStore())).then((step) => {
        if (stopped) return;
        if (first) take(step, true);
        else if (step.ok) {
          // A read on coming back keeps what's on screen when it fails, and the last line unless there's news.
          setView(step.view);
          setFailed(null);
          if (step.said) setSaid(step.said);
        }
      });
    read(true);
    // Back to the front (say, after opening the confirm link in the browser): read again, so
    // the card shows the new address, or a change cancelled elsewhere, without leaving the screen.
    let last = AppState.currentState;
    const watch = AppState.addEventListener("change", (next) => {
      const back = next === "active" && last !== "active";
      last = next;
      if (back && !running.current) read(false);
    });
    return () => {
      stopped = true;
      watch.remove();
    };
  }, [userId]);

  const deps = () => phoneEmailDeps(api, userId, deviceStore());
  return (
    <EmailCard
      view={view}
      failed={failed}
      said={said}
      busy={busy}
      typed={typed}
      onType={(v) => {
        setTyped(v);
        if (said && !said.ok) setSaid(null);
      }}
      onSend={() => {
        if (view && typed.trim()) void run(() => sendEmailChange(deps(), typed, view.email));
      }}
      onCancel={() => void run(() => cancelEmail(deps()))}
      onRetry={() => void run(() => loadEmail(deps()), true)}
    />
  );
}
