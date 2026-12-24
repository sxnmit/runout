// DMS7 "This event" for a team event, at the foot of the Settings tab as on the web: cancel (any
// time, even with money in) and reopen, remove from this phone, delete for everyone, each behind
// the web's question. The words and steps are team-manage.ts's; remove and delete are DMS6's
// removeHere and deleteEverywhere. Cancel and reopen go through the open event's apply, so they
// save like any other change and Undo takes them back. No Finish, End early or results export:
// team events have no play yet (tests/dms7-contract.md, open question 1).
// Contract: apps/mobile/tests/dms7-contract.md.
import type { Saved } from "@runout/domain/director/save-state";
import type { TeamEvent } from "@runout/domain/teams";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { ActionRow } from "@/components/director/manage/action-row";
import { sayOnList } from "@/components/director/manage/left-line";
import { MENU_LABEL, removeHere, type MenuItem } from "@/components/director/manage/manage-view";
import { ListCard, Overline } from "@/components/pool/bits";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { deleteEverywhere } from "@/lib/director/delete";
import { deleteRpc, director } from "@/lib/director/device";
import { cn } from "@/lib/utils";
import { teamCancelQuestion, teamCancelStep, teamDeleteQuestion, teamManageMenu, teamRemoveQuestion, teamReopenStep } from "./team-manage";
import { LINKS, type TeamStep } from "./team-view";

type Question = "menu" | "cancel" | "remove" | "delete";

function Alert({ text }: { text: string }) {
  return (
    <Text role="alert" className="text-small font-semibold text-status-caution">
      {text}
    </Text>
  );
}

export function TeamThisEvent({
  id,
  saved,
  apply,
  onShareDirector,
}: {
  id: string;
  saved: Saved<TeamEvent>;
  /** The open event's apply: the refusal's words, or null when it went through. */
  apply: (step: TeamStep) => Promise<string | null>;
  /** The Links section's Share director link, offered before a remove. */
  onShareDirector: () => void;
}) {
  const e = saved.t;
  const [question, setQuestion] = useState<Question>("menu");
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const open = (q: Question) => {
    setReason("");
    setTyped("");
    setProblem(null);
    setQuestion(q);
  };
  const keep = () => open("menu");

  const change = async (step: TeamStep) => {
    if (busy) return;
    setBusy(true);
    const refused = await apply(step);
    setBusy(false);
    if (refused) return setProblem(refused.endsWith(".") ? refused : `${refused}.`);
    open("menu");
  };

  /** Off this phone: back to "Events I run on this phone" with the line. */
  const leave = (line: string) => {
    sayOnList(line);
    router.replace("/director");
  };

  const remove = async () => {
    if (busy) return;
    setBusy(true);
    leave(await removeHere({ store: director().store }, id));
  };

  const deleteIt = async () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const { store, sync } = director();
    const result = await deleteEverywhere({ store, sync, rpc: deleteRpc() }, id);
    if (result.ok) return leave(result.message);
    setBusy(false);
    setProblem(result.message);
  };

  if (question === "cancel") {
    const q = teamCancelQuestion(e);
    return (
      <Card aria-label="Cancel the event">
        <CardHeader>
          <CardTitle>{q.heading}</CardTitle>
          <CardDescription>{q.text}</CardDescription>
        </CardHeader>
        <CardContent className="gap-4">
          <View className="gap-1.5">
            <Text variant="label" nativeID="team-cancel-reason">
              {q.reasonLabel}
            </Text>
            <Input value={reason} onChangeText={setReason} maxLength={q.reasonMax} placeholder={q.reasonPlaceholder} autoComplete="off" aria-labelledby="team-cancel-reason" />
          </View>
          {problem ? <Alert text={problem} /> : null}
          <View className="flex-row flex-wrap gap-2">
            <Button variant="destructive" disabled={busy} onPress={() => void change(teamCancelStep(reason))}>
              <Text>{q.confirm}</Text>
            </Button>
            <Button variant="outline" onPress={keep}>
              <Text>{q.keep}</Text>
            </Button>
          </View>
        </CardContent>
      </Card>
    );
  }

  if (question === "remove") {
    const q = teamRemoveQuestion(saved);
    return (
      <Card aria-label="Remove from this phone">
        <CardHeader>
          <CardTitle>{q.heading}</CardTitle>
        </CardHeader>
        <CardContent className="gap-4">
          {q.lines.map((line) => (
            <Text key={line} variant="muted">
              {line}
            </Text>
          ))}
          {q.warnings.map((line) => (
            <Text key={line} className="text-small font-semibold text-status-caution">
              {line}
            </Text>
          ))}
          {q.offerLink ? (
            <Button variant="outline" className="self-start" onPress={onShareDirector}>
              <Text>{LINKS.shareDirector}</Text>
            </Button>
          ) : null}
          <View className="flex-row flex-wrap gap-2">
            <Button variant="destructive" disabled={busy} onPress={() => void remove()}>
              <Text>{q.confirm}</Text>
            </Button>
            <Button variant="outline" disabled={busy} onPress={keep}>
              <Text>{q.keep}</Text>
            </Button>
          </View>
        </CardContent>
      </Card>
    );
  }

  if (question === "delete") {
    const q = teamDeleteQuestion(saved, typed);
    return (
      <Card aria-label="Delete the event">
        <CardHeader>
          <CardTitle>{q.heading}</CardTitle>
          <CardDescription>{q.text}</CardDescription>
        </CardHeader>
        <CardContent className="gap-4">
          {q.warnings.map((line) => (
            <Text key={line} className="text-small font-semibold text-status-caution">
              {line}
            </Text>
          ))}
          {q.notes.map((line) => (
            <Text key={line} variant="muted">
              {line}
            </Text>
          ))}
          <View className="gap-1.5">
            <Text variant="label" nativeID="team-delete-confirm">
              {q.confirmLabel}
            </Text>
            <Input value={typed} onChangeText={setTyped} autoComplete="off" autoCapitalize="none" autoCorrect={false} spellCheck={false} aria-labelledby="team-delete-confirm" />
          </View>
          {problem ? <Alert text={problem} /> : null}
          <View className="flex-row flex-wrap gap-2">
            {/* Raised with muted text until the name matches, never a dimmed red. */}
            <Button
              variant={q.ready ? "destructive" : "secondary"}
              disabled={!q.ready || busy}
              className={cn(!q.ready && "opacity-100")}
              onPress={() => void deleteIt()}
            >
              <Text className={cn(!q.ready && "text-muted-foreground")}>{busy ? q.busyButton : q.button}</Text>
            </Button>
            <Button variant="outline" disabled={busy} onPress={keep}>
              <Text>{q.keep}</Text>
            </Button>
          </View>
        </CardContent>
      </Card>
    );
  }

  const menu = teamManageMenu(e);
  const press = (m: MenuItem) => (m.id === "reopen" ? void change(teamReopenStep()) : open(m.id as Question));
  return (
    <View className="gap-2" aria-label={MENU_LABEL}>
      <Overline>{MENU_LABEL}</Overline>
      {/* One list card, as the lives event's manage screen; Delete is last in danger text and
          fills red only inside its confirm. */}
      <ListCard>
        {menu.map((m, i) => (
          <ActionRow
            key={m.id}
            label={m.label}
            detail={m.detail}
            danger={m.danger}
            last={i === menu.length - 1}
            disabled={busy && m.id === "reopen"}
            onPress={() => press(m)}
          />
        ))}
      </ListCard>
      {problem ? <Alert text={problem} /> : null}
    </View>
  );
}
