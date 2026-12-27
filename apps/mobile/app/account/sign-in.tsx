import { router } from "expo-router";
import { useState } from "react";
import { Field, LinkRow, StatusLine } from "@/components/account/parts";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { ME_ROUTES, OFF_MESSAGE } from "@/lib/account";
import { signIn, type Step } from "@/lib/auth-steps";
import { accountAuth } from "@/lib/use-account";

// /account/sign-in (PH7): email and password through Supabase Auth. The session goes to the
// secure store (lib/auth-options.ts); the Me tab then finishes a waiting sign-up on its own.
export default function SignInScreen() {
  const auth = accountAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<Step | null>(null);
  const send = async () => {
    if (!auth || busy) return;
    setBusy(true);
    const r = await signIn(auth, { email, password });
    setBusy(false);
    setStep(r);
    if (r.ok) {
      setPassword("");
      router.replace("/me");
    }
  };
  const problem = (field: "email" | "password") => (step && !step.ok && step.field === field ? step.message : null);
  return (
    <Screen>
      <Text variant="h1">Sign in</Text>
      <Card>
        <CardContent className="gap-4">
          {!auth ? <Text variant="muted">{OFF_MESSAGE}</Text> : null}
          <Field
            label="Email"
            value={email}
            onChangeText={setEmail}
            problem={problem("email")}
            autoComplete="email"
            textContentType="emailAddress"
            keyboardType="email-address"
            autoCapitalize="none"
          />
          <Field
            label="Password"
            value={password}
            onChangeText={setPassword}
            problem={problem("password")}
            secureTextEntry
            autoComplete="current-password"
            textContentType="password"
            autoCapitalize="none"
            onSubmitEditing={() => void send()}
          />
          <Button onPress={() => void send()} disabled={!auth || busy}>
            <Text>{busy ? "Signing in" : "Sign in"}</Text>
          </Button>
          <StatusLine step={step && (step.ok || step.field === null) ? step : null} />
        </CardContent>
      </Card>
      <Card className="py-0">
        <CardHeader className="py-3">
          <CardTitle className="text-body">Other ways</CardTitle>
        </CardHeader>
        <LinkRow label="Forgot your password?" href={ME_ROUTES.forgot} />
        <LinkRow label="Create an account" href={ME_ROUTES.signUp} />
        <LinkRow label="Didn't get your confirm email?" href={ME_ROUTES.confirm} />
      </Card>
    </Screen>
  );
}
