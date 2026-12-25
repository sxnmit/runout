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
import { joinCodeField, joinProblems, withoutError } from "./view.ts";

type Props = {
  /** The code from the invite link, or null when the person pastes it. */
  code: string | null;
  onJoined(path: string): void;
  /** How the form joins; the join screen passes joinTeam with the app's dependencies. */
  join?: (form: JoinFields) => Promise<Outcome<{ path: string; team: TeamCode }>>;
};

const KEYS = ["code", "name", "phone", "email"] as const;
type Key = (typeof KEYS)[number];
const CHECK_FIELDS = "Check the fields marked above.";

export function JoinForm({ code, onJoined, join = (f) => joinTeam(appLeagueDeps(), f) }: Props) {
  const codeField = joinCodeField(code);
  const [form, setForm] = useState<JoinFields>({ code: codeField.value, name: "", phone: "", email: "" });
  const [errors, setErrors] = useState<Partial<Record<Key, string>>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const set = (k: Key) => (v: string) => {
    setForm((f) => ({ ...f, [k]: v }));
    // An error goes once its field is being fixed.
    setErrors((e) => withoutError(e, k));
  };

  const send = async () => {
    const problems = joinProblems(form);
    setErrors(problems);
    if (Object.keys(problems).length) return setMessage(null);
    setSending(true);
    setMessage(null);
    const out = await join(form);
    setSending(false);
    if (out.ok) return onJoined(out.data.path);
    // A field's error shows on that field only; anything else above the button.
    const onField = out.field !== null && (KEYS as readonly string[]).includes(out.field);
    if (onField) setErrors({ [out.field as Key]: out.message });
    setMessage(onField ? null : out.message);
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
      <Said text={message ?? (KEYS.some((k) => errors[k]) ? CHECK_FIELDS : null)} tone="error" />
      <Button onPress={send} disabled={sending} aria-busy={sending}>
        <Text>{sending ? "Joining" : "Join the team"}</Text>
      </Button>
    </View>
  );
}
