import { router } from "expo-router";
import { useMemo, useState } from "react";
import { View } from "react-native";
import { CheckRow, Field, LinkRow, openPage, StatusLine } from "@/components/account/parts";
import { ResendConfirm } from "@/components/account/resend-confirm";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { canSubmitSignUp, createAccount, emptySignUp, ME_ROUTES, OFF_MESSAGE, signUpProblems, type FormProblem, type SignUpForm } from "@/lib/account";
import { accountPageUrl } from "@/lib/account-auth";
import { marketingLabel, signupVersionLines } from "@runout/api/account-consent";
import { accountDeps } from "@/lib/use-account";

type Field = NonNullable<FormProblem["field"]>;

// /account/sign-up (PH7): name, email, password and the person's own ticks for the terms and
// the privacy notice (marketing optional, off). Create account stays off until every rule
// passes. The ticks are sent exactly as given, with the versions shown under the boxes
// (lib/account.ts createAccount).
export default function SignUpScreen() {
  const deps = useMemo(() => accountDeps(), []);
  const [form, setForm] = useState<SignUpForm>(emptySignUp);
  const [touched, setTouched] = useState<Partial<Record<Field, true>>>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string; field?: FormProblem["field"] } | null>(null);
  // What the form said once sent, and the email it went to (for "send it again"; never kept past this screen).
  const [sent, setSent] = useState<{ message: string; email: string } | null>(null);

  const problems = signUpProblems(form);
  // The versions these boxes agree to, sent with the ticks (createAccount).
  const [termsLine, privacyLine] = signupVersionLines(form.shown);
  const problemOf = (field: Field) => {
    if (result && !result.ok && result.field === field) return result.message;
    return touched[field] ? (problems.find((p) => p.field === field)?.message ?? null) : null;
  };
  const set = <K extends keyof SignUpForm>(key: K, value: SignUpForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setResult(null);
  };
  const touch = (field: Field) => setTouched((t) => ({ ...t, [field]: true }));

  const send = async () => {
    if (busy || !canSubmitSignUp(form)) return;
    setBusy(true);
    const made = await createAccount(deps, form);
    setBusy(false);
    if (made.ok && made.kind === "signed-in") {
      setForm(emptySignUp());
      router.replace("/me");
    } else if (made.ok && made.kind === "finish") {
      // A version changed since this form showed it: the account screen shows the new one to agree to.
      setForm(emptySignUp());
      router.replace(ME_ROUTES.account);
    } else if (made.ok) {
      setSent({ message: made.message, email: form.email.trim() });
      setForm(emptySignUp());
    } else {
      setResult({ ok: false, message: made.message, field: made.field });
    }
  };

  if (sent) {
    return (
      <Screen>
        <Text variant="h1">Check your email</Text>
        <Card>
          <CardHeader>
            <CardDescription role="status">{sent.message}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button onPress={() => router.replace(ME_ROUTES.signIn)}>
              <Text>Go to sign in</Text>
            </Button>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Didn&apos;t get it?</CardTitle>
            <CardDescription>It can take a few minutes. Check your spam folder, then send it again to {sent.email}.</CardDescription>
          </CardHeader>
          <CardContent className="gap-3">
            <ResendConfirm email={sent.email} />
          </CardContent>
        </Card>
      </Screen>
    );
  }

  return (
    <Screen>
      <Text variant="h1">Create your account</Text>
      <Card>
        <CardHeader>
          <CardTitle>Keep your sign-ups and results in one place</CardTitle>
          <CardDescription>Runout keeps your name, email and what you agree to below. Nothing else.</CardDescription>
        </CardHeader>
        <CardContent className="gap-4">
          {!deps.auth ? <Text variant="muted">{OFF_MESSAGE}</Text> : null}
          <Field
            label="Your name"
            hint="The name people know you by at the hall."
            value={form.displayName}
            onChangeText={(v) => set("displayName", v)}
            onBlur={() => touch("displayName")}
            problem={problemOf("displayName")}
            autoComplete="name"
            textContentType="name"
            autoCapitalize="words"
          />
          <Field
            label="Email"
            value={form.email}
            onChangeText={(v) => set("email", v)}
            onBlur={() => touch("email")}
            problem={problemOf("email")}
            autoComplete="email"
            textContentType="emailAddress"
            keyboardType="email-address"
            autoCapitalize="none"
          />
          <Field
            label="Password"
            hint="At least 10 characters."
            value={form.password}
            onChangeText={(v) => set("password", v)}
            onBlur={() => touch("password")}
            problem={problemOf("password")}
            secureTextEntry
            autoComplete="new-password"
            textContentType="newPassword"
            autoCapitalize="none"
          />
          <View className="gap-2">
            <CheckRow
              checked={form.terms}
              onChange={(v) => {
                set("terms", v);
                touch("terms");
              }}
              problem={problemOf("terms")}
            >
              <Text>I agree to the terms of use</Text>
            </CheckRow>
            <Text variant="muted">{termsLine}</Text>
            <CheckRow
              checked={form.privacy}
              onChange={(v) => {
                set("privacy", v);
                touch("privacy");
              }}
              problem={problemOf("privacy")}
            >
              <Text>I agree to the privacy notice</Text>
            </CheckRow>
            <Text variant="muted">{privacyLine}</Text>
            <CheckRow checked={form.marketing} onChange={(v) => set("marketing", v)}>
              <Text>{marketingLabel(true)}</Text>
            </CheckRow>
          </View>
          <View className="flex-row flex-wrap gap-x-4">
            <Button variant="link" size="sm" className="px-0" onPress={() => void openPage(accountPageUrl("terms"))}>
              <Text>Read the terms</Text>
            </Button>
            <Button variant="link" size="sm" className="px-0" onPress={() => void openPage(accountPageUrl("privacy"))}>
              <Text>Read the privacy notice</Text>
            </Button>
          </View>
          <Button onPress={() => void send()} disabled={!deps.auth || busy || !canSubmitSignUp(form)}>
            <Text>{busy ? "Creating your account" : "Create account"}</Text>
          </Button>
          <StatusLine step={result && (result.ok || !result.field) ? result : null} />
        </CardContent>
      </Card>
      <Card className="py-0">
        <LinkRow label="Already have an account? Sign in" href={ME_ROUTES.signIn} />
      </Card>
    </Screen>
  );
}
