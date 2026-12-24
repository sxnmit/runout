// DMS8 a captain's team request from a team event's shared link: the web's TeamSignupForm
// (apps/events/components/team-public.tsx, PR 80). One row per player (SL one digit), the combined
// SL against the cap, checked first with the domain's rules (nothing sent on a problem), sent once.
// What the captain types is held by this form only: never kept on the phone or logged. The phone
// and email go only in the request's body, to the host. Once open, the form stays even if
// sign-ups close, so a captain halfway through keeps what they typed and is told why it can't go.
// QA minors 4 and 5: the combined skill level problem shows once, every problem is a sentence, and
// what a send found is checked again as the captain types (liveProblems), so fixed problems go.
import type { TeamSignupField } from "@runout/domain/team-signup";
import type { PublicTeamEvent } from "@runout/domain/teams";
import { useMemo, useState } from "react";
import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { configFromEnv } from "@/lib/public-event";
import { JOIN, blankJoin, createTeamJoin, joinForm, liveProblems, sentence, slDigit, type ShownProblems, type TeamJoinDraft } from "@/lib/team-signup";
import { createTeamSignupServer, type TeamSignupReply } from "@/lib/team-signup-server";
import { cn } from "@/lib/utils";

type Sent = { reply: TeamSignupReply; team: string };
type TextKey = "teamName" | "captainName" | "captainPhone" | "email";

function FieldError({ message }: { message: string | undefined }) {
  return message ? (
    <Text className="text-small font-semibold text-status-caution" role="alert">
      {sentence(message)}
    </Text>
  ) : null;
}

export function TeamJoinForm({
  id,
  page,
  closed,
  onCancel,
  onClosed,
  onSent,
}: {
  id: string;
  page: PublicTeamEvent;
  /** Sign-ups are shown closed: the form stays, nothing is sent. */
  closed: boolean;
  onCancel: () => void;
  /** The server said sign-ups closed: read the summary again. */
  onClosed: () => void;
  onSent: (sent: Sent) => void;
}) {
  const join = useMemo(() => createTeamJoin({ id, server: createTeamSignupServer({ config: configFromEnv() }) }), [id]);
  const [draft, setDraft] = useState<TeamJoinDraft>(() => blankJoin(page));
  // What the last send found, with the form as sent; shown as liveProblems while the captain fixes it.
  const [shown, setShown] = useState<ShownProblems | null>(null);
  const [sending, setSending] = useState(false);
  const problems = liveProblems(page, shown, draft);
  const view = joinForm(page, draft, problems, closed, sending);
  const problemFor = (field: TeamSignupField) => problems.find((p) => p.field === field)?.message;

  const set = (key: TextKey) => (value: string) => setDraft((d) => ({ ...d, [key]: value }));
  const setPlayer = (i: number, patch: Partial<{ name: string; sl: string }>) =>
    setDraft((d) => ({ ...d, players: d.players.map((p, j) => (j === i ? { ...p, ...patch } : p)) }));

  const submit = async () => {
    setSending(true);
    setShown(null);
    const sent = draft;
    const result = await join.send(page, sent, closed);
    // A second tap while the first is on its way: the first one's answer settles the form.
    if (result.kind === "busy") return;
    setSending(false);
    if (result.kind === "sent") return onSent({ reply: result.reply, team: result.team });
    if (result.kind === "problems") {
      setShown({ problems: result.problems, sent });
      if (result.closed) onClosed();
    }
  };

  const field = (key: Exclude<TextKey, "captainPhone">, label: string, extra: Partial<React.ComponentProps<typeof Input>>) => {
    const labelId = `team-join-${key}`;
    const problem = problemFor(key);
    return (
      <View className="gap-1.5">
        <Text variant="label" nativeID={labelId}>
          {label}
        </Text>
        <Input value={draft[key]} onChangeText={set(key)} aria-labelledby={labelId} aria-invalid={problem ? true : undefined} className={cn(problem && "border-status-caution")} {...extra} />
        <FieldError message={problem} />
      </View>
    );
  };

  return (
    <Card aria-label="Team registration">
      <CardHeader>
        <CardTitle>{view.heading}</CardTitle>
        {view.closedNote ? (
          <Text className="text-small font-semibold text-status-caution" role="status">
            {view.closedNote}
          </Text>
        ) : null}
      </CardHeader>
      <CardContent className="gap-4">
        {field("teamName", "Team name", { autoComplete: "off", autoCorrect: false, autoCapitalize: "words" })}
        {field("captainName", "Captain's name", { autoComplete: "name", autoCapitalize: "words", textContentType: "name" })}
        <View className="gap-1.5">
          <Text variant="label" nativeID="team-join-captainPhone">
            Captain&apos;s phone
          </Text>
          <Input
            value={draft.captainPhone}
            onChangeText={set("captainPhone")}
            keyboardType="phone-pad"
            autoComplete="tel"
            textContentType="telephoneNumber"
            aria-labelledby="team-join-captainPhone"
            aria-describedby="team-join-contact-note"
            aria-invalid={problemFor("captainPhone") ? true : undefined}
            className={cn(problemFor("captainPhone") && "border-status-caution")}
          />
          <FieldError message={problemFor("captainPhone")} />
          <Text variant="caption" nativeID="team-join-contact-note">
            {JOIN.contactNote}
          </Text>
        </View>
        {field("email", "Email (optional)", { keyboardType: "email-address", autoComplete: "email", autoCapitalize: "none", autoCorrect: false, textContentType: "emailAddress" })}

        <Text variant="muted">{view.playersNote}</Text>
        {draft.players.map((p, i) => {
          const n = i + 1;
          const nameProblem = problemFor(`player-${n}-name`);
          const slProblem = problemFor(`player-${n}-sl`);
          return (
            <View key={i} className="gap-1">
              <View className="flex-row items-end gap-3">
                <View className="flex-1 gap-1.5">
                  <Text variant="label" nativeID={`team-join-player-${n}`}>
                    Player {n}
                  </Text>
                  <Input
                    value={p.name}
                    onChangeText={(name) => setPlayer(i, { name })}
                    autoComplete="off"
                    autoCorrect={false}
                    autoCapitalize="words"
                    aria-labelledby={`team-join-player-${n}`}
                    aria-invalid={nameProblem ? true : undefined}
                    className={cn(nameProblem && "border-status-caution")}
                  />
                </View>
                <View className="w-16 gap-1.5">
                  <Text variant="label">SL</Text>
                  <Input
                    value={p.sl}
                    onChangeText={(typed) => setPlayer(i, { sl: slDigit(typed) })}
                    keyboardType="number-pad"
                    maxLength={1}
                    aria-label={`Player ${n} skill level`}
                    accessibilityLabel={`Player ${n} skill level`}
                    aria-invalid={slProblem || problemFor("slTotal") ? true : undefined}
                    className={cn("text-center", (slProblem || problemFor("slTotal")) && "border-status-caution")}
                  />
                </View>
              </View>
              <FieldError message={nameProblem} />
              <FieldError message={slProblem} />
            </View>
          );
        })}

        <View className="flex-row items-baseline justify-between rounded-control bg-raised px-3 py-2">
          <Text className="text-small">Combined skill level</Text>
          <Text className={cn("font-semibold", view.overCap && "text-status-caution")}>{view.total}</Text>
        </View>
        <FieldError message={problemFor("slTotal")} />

        {view.summary ? (
          <Text className="text-small font-semibold text-status-caution" role="alert">
            {view.summary}
          </Text>
        ) : null}

        <View className="flex-row flex-wrap gap-2">
          <Button disabled={view.submitDisabled} onPress={() => void submit()}>
            <Text>{view.submitLabel}</Text>
          </Button>
          <Button variant="outline" onPress={onCancel}>
            <Text>{JOIN.cancel}</Text>
          </Button>
        </View>
      </CardContent>
    </Card>
  );
}
