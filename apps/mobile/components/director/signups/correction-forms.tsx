// The director's Edit form on the phone's Sign-ups tabs: a player's sign-up (name, phone, email)
// in its bottom sheet, and a team's request (team name, captain's contact, each player's name)
// on its card. What Save and Cancel do is @runout/domain/director/correction's, the web's one
// copy; these only draw the form and hold no state of their own (the tab's corrector does, in
// memory only). Save is off while it is on its way, so a second tap sends nothing.
import { CORRECTION_WORDS, DETAIL_LABEL, SIGNUP_DETAIL_FIELDS, withPlayerName, type Correction, type Corrector } from "@runout/domain/director/correction";
import type { SignupDetails } from "@runout/domain/signup";
import type { TeamSignupInput } from "@runout/domain/team-signup";
import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";

type Keyboard = "default" | "phone-pad" | "email-address";

function Field({
  id,
  label,
  value,
  keyboard,
  saving,
  onChange,
  onSubmit,
}: {
  id: string;
  label: string;
  value: string;
  keyboard: Keyboard;
  saving: boolean;
  onChange: (text: string) => void;
  onSubmit: () => void;
}) {
  return (
    <View className="gap-1.5">
      <Text variant="label" nativeID={id}>
        {label}
      </Text>
      <Input
        value={value}
        editable={!saving}
        onChangeText={onChange}
        onSubmitEditing={onSubmit}
        keyboardType={keyboard}
        autoCapitalize={keyboard === "default" ? "words" : "none"}
        autoComplete="off"
        autoCorrect={false}
        returnKeyType="done"
        aria-labelledby={id}
      />
    </View>
  );
}

/** The checks' problems, or the server's refusal, under the fields. */
function Problems({ state }: { state: Correction<unknown> }) {
  const lines = state.message ? [state.message] : state.problems;
  if (lines.length === 0) return null;
  return (
    <View role="alert" className="gap-1">
      {lines.map((line) => (
        <Text key={line} className="text-small font-semibold text-destructive">
          {line}
        </Text>
      ))}
    </View>
  );
}

function Buttons({ state, onSave, onCancel }: { state: Correction<unknown>; onSave: () => void; onCancel: () => void }) {
  return (
    <View className="flex-row flex-wrap gap-2">
      <Button accessibilityRole="button" disabled={state.saving} accessibilityState={{ busy: state.saving, disabled: state.saving }} onPress={onSave}>
        <Text>{state.saving ? CORRECTION_WORDS.saving : CORRECTION_WORDS.save}</Text>
      </Button>
      <Button variant="outline" accessibilityRole="button" disabled={state.saving} onPress={onCancel}>
        <Text>{CORRECTION_WORDS.cancel}</Text>
      </Button>
    </View>
  );
}

const KEYBOARD: Record<(typeof SIGNUP_DETAIL_FIELDS)[number], Keyboard> = { name: "default", phone: "phone-pad", email: "email-address" };

/** A player's sign-up. `inPlayers`: the player list keeps its own copy of the name. */
export function SignupEditForm({
  name,
  state,
  corrector,
  inPlayers,
  onSave,
}: {
  name: string;
  state: Correction<SignupDetails>;
  corrector: Corrector<SignupDetails>;
  inPlayers: boolean;
  onSave: () => void;
}) {
  return (
    <View className="gap-3" aria-label={`Edit ${name}`}>
      <Text variant="muted">{CORRECTION_WORDS.signupNote}</Text>
      {inPlayers ? <Text variant="muted">{CORRECTION_WORDS.inPlayers}</Text> : null}
      {SIGNUP_DETAIL_FIELDS.map((field) => (
        <Field
          key={field}
          id={`signup-edit-${field}`}
          label={DETAIL_LABEL[field]}
          value={state.draft[field]}
          keyboard={KEYBOARD[field]}
          saving={state.saving}
          onChange={(text) => corrector.edit((d) => ({ ...d, [field]: text }))}
          onSubmit={onSave}
        />
      ))}
      <Problems state={state} />
      <Buttons state={state} onSave={onSave} onCancel={() => corrector.cancel()} />
    </View>
  );
}

/** A team's request: the team name, the captain's name, phone and email, and each player's name (their SL stays). */
export function TeamRequestEditForm({
  teamName,
  state,
  corrector,
  onSave,
}: {
  teamName: string;
  state: Correction<TeamSignupInput>;
  corrector: Corrector<TeamSignupInput>;
  onSave: () => void;
}) {
  const d = state.draft;
  const field = (id: string, label: string, value: string, keyboard: Keyboard, change: (text: string) => (x: TeamSignupInput) => TeamSignupInput) => (
    <Field
      key={id}
      id={`team-edit-${id}`}
      label={label}
      value={value}
      keyboard={keyboard}
      saving={state.saving}
      onChange={(text) => corrector.edit(change(text))}
      onSubmit={onSave}
    />
  );
  return (
    <View className="gap-3" aria-label={`Edit ${teamName}`}>
      <Text variant="muted">{CORRECTION_WORDS.teamNote}</Text>
      {field("team", "Team name", d.teamName, "default", (text) => (x) => ({ ...x, teamName: text }))}
      {field("captain", "Captain's name", d.captainName, "default", (text) => (x) => ({ ...x, captainName: text }))}
      {field("phone", "Captain's phone", d.captainPhone, "phone-pad", (text) => (x) => ({ ...x, captainPhone: text }))}
      {field("email", "Email (optional)", d.email, "email-address", (text) => (x) => ({ ...x, email: text }))}
      {d.players.map((p, i) => field(`player-${i}`, `Player ${i + 1} (SL ${p.sl})`, p.name, "default", (text) => (x) => withPlayerName(x, i, text)))}
      <Problems state={state} />
      <Buttons state={state} onSave={onSave} onCancel={() => corrector.cancel()} />
    </View>
  );
}
