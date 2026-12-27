import { useState } from "react";
import { Field, StatusLine } from "@/components/account/parts";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { resendConfirm } from "@/lib/account-auth";
import type { Step } from "@/lib/auth-steps";
import { resendAuth } from "@/lib/use-account";

/**
 * Send the confirm email again (D-A11). With `email` (just after sign-up) it is one button for that
 * email; without, it asks for the email. The same words whatever the email (lib/account-auth.ts
 * resendConfirm), and the button can't send twice while one is going.
 */
export function ResendConfirm({ email: given }: { email?: string }) {
  const auth = resendAuth();
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<Step | null>(null);
  const email = given ?? typed;
  const send = async () => {
    if (!auth || busy) return;
    setBusy(true);
    setStep(await resendConfirm(auth, { email }));
    setBusy(false);
  };
  return (
    <>
      {given === undefined ? (
        <Field
          label="The email you signed up with"
          value={typed}
          onChangeText={setTyped}
          problem={step && !step.ok && step.field === "email" ? step.message : null}
          autoComplete="email"
          textContentType="emailAddress"
          keyboardType="email-address"
          autoCapitalize="none"
          onSubmitEditing={() => void send()}
        />
      ) : null}
      <Button variant={given === undefined ? "default" : "secondary"} onPress={() => void send()} disabled={!auth || busy || email.trim() === ""}>
        <Text>{busy ? "Sending" : "Send the confirm email again"}</Text>
      </Button>
      <StatusLine step={step && (step.ok || step.field !== "email" || given !== undefined) ? step : null} />
    </>
  );
}
