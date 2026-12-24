// Joining a team from its invite: the join code (filled from the link or pasted, always editable), your name,
// phone and, if you like, email. Checked here first, then sent by joinTeam.
// PL8 (tests/pl8-contract.md, line 2).

import { useState } from "react";
import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { joinTeam, type JoinForm as JoinFields, type Outcome } from "./calls.ts";
import type { TeamCode } from "./codes.ts";
import { appLeagueDeps } from "./app-deps.ts";
import { Field, Said } from "./parts.tsx";
import { joinCodeField, joinProblems } from "./view.ts";

type Props = {
  /** The code from the invite link, or null when the person pastes it. */
  code: string | null;
  onJoined(path: string): void;
  /** How the form joins; the join screen passes joinTeam with the app's dependencies. */
  join?: (form: JoinFields) => Promise<Outcome<{ path: string; team: TeamCode }>>;
};

type Key = "code" | "name" | "phone" | "email";

export function JoinForm({ code, onJoined, join = (f) => joinTeam(appLeagueDeps(), f) }: Props) {
  const codeField = joinCodeField(code);
  const [form, setForm] = useState<JoinFields>({ code: codeField.value, name: "", phone: "", email: "" });
  const [errors, setErrors] = useState<Partial<Record<Key, string>>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const set = (k: Key) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  const send = async () => {
    const problems = joinProblems(form);
    setErrors(problems);
    if (Object.keys(problems).length) return setMessage("Check the fields marked above.");
    setSending(true);
    setMessage(null);
    const out = await join(form);
    setSending(false);
    if (out.ok) return onJoined(out.data.path);
    if (out.field && ["code", "name", "phone", "email"].includes(out.field)) setErrors({ [out.field]: out.message });
    setMessage(out.message);
  };

  return (
    <View className="gap-4">
      <Field label="Join code" value={form.code} onChangeText={set("code")} error={errors.code} autoCapitalize="none" autoCorrect={false} hint={codeField.hint} />
      <Field label="Your name" value={form.name} onChangeText={set("name")} error={errors.name} autoComplete="name" textContentType="name" />
      <Field
        label="Phone"
        value={form.phone}
        onChangeText={set("phone")}
        error={errors.phone}
        keyboardType="phone-pad"
        autoComplete="tel"
        textContentType="telephoneNumber"
      />
      <Field
        label="Email (optional)"
        value={form.email}
        onChangeText={set("email")}
        error={errors.email}
        keyboardType="email-address"
        autoCapitalize="none"
        autoComplete="email"
        textContentType="emailAddress"
      />
      <Said text={message} tone="error" />
      <Button onPress={send} disabled={sending} aria-busy={sending}>
        <Text>{sending ? "Joining" : "Join the team"}</Text>
      </Button>
    </View>
  );
}
