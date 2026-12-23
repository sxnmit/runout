import { useState } from "react";
import { BackButton, Field, StatusLine } from "@/components/account/parts";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { sendReset } from "@/lib/account-auth";
import type { Step } from "@/lib/auth-steps";
import { accountAuth } from "@/lib/use-account";

// /account/forgot (PH7): emails a reset link that opens Reset (the app's screen when it's
// installed, else the web reset page). The same words whether or not the email has an account.
export default function ForgotScreen() {
  const auth = accountAuth();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<Step | null>(null);
  const send = async () => {
    if (!auth || busy) return;
    setBusy(true);
    setStep(await sendReset(auth, { email }));
    setBusy(false);
  };
  return (
    <Screen>
      <BackButton />
      <Text variant="h1">Forgot your password?</Text>
      <Card>
        <CardHeader>
          <CardTitle>Get a reset link</CardTitle>
          <CardDescription>We&apos;ll email a link to choose a new password. It works once and expires within an hour.</CardDescription>
        </CardHeader>
        <CardContent className="gap-4">
          <Field
            label="Email"
            value={email}
            onChangeText={setEmail}
            problem={step && !step.ok && step.field === "email" ? step.message : null}
            autoComplete="email"
            textContentType="emailAddress"
            keyboardType="email-address"
            autoCapitalize="none"
            onSubmitEditing={() => void send()}
          />
          <Button onPress={() => void send()} disabled={!auth || busy || email.trim() === ""}>
            <Text>{busy ? "Sending" : "Send the link"}</Text>
          </Button>
          <StatusLine step={step && (step.ok || step.field !== "email") ? step : null} />
        </CardContent>
      </Card>
    </Screen>
  );
}
