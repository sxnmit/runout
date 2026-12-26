// DMS7 Settings tab: the web team director's Settings tab: the event's details, fees, cap and SL
// cap, how to register, the Links section (sign-up page and director link to the share sheet,
// with what the sign-up page keeps private) and "This event" (cancel, reopen, remove, delete).
// Fields commit through textChange and numberChange (team-view.ts) and the open event's apply;
// updateEvent's own refusals (a cap below the teams holding spots) show under the field.
// DMS8: after "Share sign-up page", the web's note when sign-ups are closed (afterShareNote).
// Contract: apps/mobile/tests/dms7-contract.md.
import type { TeamEvent } from "@runout/domain/teams";
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useOpenDirectorEvent } from "@/components/director/event-context";
import { shareSheet } from "@/components/director/export/share-sheet";
import { ChangeField, type TeamApply } from "@/components/director/team/team-fields";
import { useOpenTeamSignups } from "@/components/director/team/team-signups-context";
import { TeamThisEvent } from "@/components/director/team/team-this-event";
import {
  LINKS,
  TEAM_NUMBER_FIELDS,
  TEAM_TEXT_FIELDS,
  numberChange,
  savedTextProblem,
  shareTeamLink,
  shareTone,
  teamLinks,
  textChange,
  type TeamNumberField,
  type TeamTextField,
} from "@/components/director/team/team-view";
import { RunAgainCard } from "@/components/director/run-again/run-again-card";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { afterShareNote } from "@/lib/director/team-signups";

const DETAILS: TeamTextField[] = ["name", "date", "startTime", "venue", "format"];
const NUMBERS: TeamNumberField[] = ["teamFee", "deposit", "maxTeams", "slCap"];
const PLACEHOLDER: Partial<Record<TeamTextField, string>> = { date: "YYYY-MM-DD", startTime: "7:30 PM" };

export default function TeamSettingsTab() {
  const event = useOpenDirectorEvent<TeamEvent>();
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  const signups = useOpenTeamSignups();
  const [said, setSaid] = useState<string | null>(null);
  const [shareNote, setShareNote] = useState<string | null>(null);

  const saved = event.saved;
  if (!saved) return null;
  const e = saved.t;
  const apply: TeamApply = async (step) => {
    const done = await event.apply(step);
    return done.ok ? null : done.message;
  };
  const links = teamLinks(e.id, saved.key);
  const share = async (link: string) => {
    setShareNote(null);
    setSaid(await shareTeamLink(shareSheet, link));
  };
  // The web's note after sharing the sign-up page while sign-ups are closed.
  const shareSignup = async () => {
    await share(links.signup);
    setShareNote(afterShareNote(signups.state.admin));
  };

  const text = (field: TeamTextField, multiline = false) => (
    <ChangeField
      key={field}
      id={field}
      label={TEAM_TEXT_FIELDS[field]}
      value={e[field]}
      change={(typed) => textChange(e, field, typed)}
      apply={apply}
      placeholder={PLACEHOLDER[field]}
      multiline={multiline}
      savedProblem={savedTextProblem(e, field)}
    />
  );

  return (
    <Screen className="pt-4">
      <View className="gap-4">{DETAILS.map((field) => text(field))}</View>

      <View className="gap-4">
        {NUMBERS.map((field) => (
          <ChangeField
            key={field}
            id={field}
            label={TEAM_NUMBER_FIELDS[field].label}
            value={String(e[field])}
            change={(typed) => numberChange(e, field, typed)}
            apply={apply}
            keyboard={TEAM_NUMBER_FIELDS[field].rule.money ? "money" : "count"}
          />
        ))}
      </View>

      {text("registerInfo", true)}

      <View className="gap-2">
        <Text variant="label" className="text-muted-foreground">
          {LINKS.label}
        </Text>
        <Button variant="outline" onPress={() => void shareSignup()}>
          <Text>{LINKS.shareSignup}</Text>
        </Button>
        <Button variant="outline" onPress={() => void share(links.director)}>
          <Text>{LINKS.shareDirector}</Text>
        </Button>
        <Text variant="caption">{LINKS.directorNote}</Text>
        <Text variant="muted">{LINKS.privacyNote}</Text>
        {said ? (
          <Text
            role={shareTone(said) === "ok" ? "status" : "alert"}
            className={shareTone(said) === "ok" ? "text-small font-semibold text-status-ok" : "text-small font-semibold text-status-caution"}
          >
            {said}
          </Text>
        ) : null}
        {shareNote ? (
          <Text role="status" className="text-small font-semibold text-status-caution">
            {shareNote}
          </Text>
        ) : null}
      </View>

      <RunAgainCard event={e} />
      <TeamThisEvent id={id} saved={saved} apply={apply} onShareDirector={() => void share(links.director)} />
    </Screen>
  );
}
