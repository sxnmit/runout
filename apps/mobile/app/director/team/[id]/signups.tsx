// DMS8 the team event's Sign-ups tab (contract: apps/mobile/tests/dms8-contract.md, part B): the
// web's TeamSignupsTab (apps/events/components/team-signups.tsx, PR 80). Open or close team
// sign-ups, share the sign-up page, and add, decline or restore the teams that ask. Adding puts
// the team on the event through the open event's apply (so it saves like any change, waiting on
// its deposit), then marks the request added. The request list, with captains' phones and emails,
// comes from the shell's useTeamSignups and is held in memory only. Edit on a request (asking or
// declined) corrects its team name, captain's contact and players' names through the tab's
// corrector (@runout/domain/director/correction, the web's one copy), in memory only too.
// QA minor 3: Add team, Yes decline and Restore take their card off the list, so the focus goes to
// the "Asking to join" heading instead of being dropped on the page.
import { savedLine, teamDraft, teamRequestCorrector } from "@runout/domain/director/correction";
import { cleanName } from "@runout/domain/team-signup";
import type { TeamEvent } from "@runout/domain/teams";
import { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useOpenDirectorEvent } from "@/components/director/event-context";
import { shareSheet } from "@/components/director/export/share-sheet";
import { EditButton, RequestCard, type TeamEditing } from "@/components/director/team/request-card";
import { TeamRequestEditForm } from "@/components/director/signups/correction-forms";
import { useOpenTeamSignups } from "@/components/director/team/team-signups-context";
import { shareTeamLink, shareTone, teamLinks } from "@/components/director/team/team-view";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { TEAM_SIGNUP_WORDS, teamSignupsView, teamSignupsWaitLine, type TeamChange } from "@/lib/director/team-signups";
import { useCorrector } from "@/lib/director/use-correction";
import { useFocusNext } from "@/lib/use-focus-next";
import { cn } from "@/lib/utils";

export default function TeamSignupsTab() {
  const event = useOpenDirectorEvent<TeamEvent>();
  const signups = useOpenTeamSignups();
  const { state } = signups;
  const [said, setSaid] = useState<string | null>(null);
  const [declinedOpen, setDeclinedOpen] = useState(false);
  const [toggling, setToggling] = useState(false);
  const { focusNext, target } = useFocusNext<"asking">();
  // The newest controller's edit (a new key starts a new one), for the corrector made once.
  const edit = useRef(signups.edit);
  useEffect(() => {
    edit.current = signups.edit;
  });
  const [corrector, correction] = useCorrector(() =>
    teamRequestCorrector({
      send: async (requestId, team) => {
        const r = await edit.current(requestId, team);
        return r.ok ? { ok: true } : { ok: false, message: r.message };
      },
    }),
  );

  // The list is polled in the background; opening the tab reads it now, as the web.
  const refresh = signups.refresh;
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const saved = event.saved;
  if (!saved) return null;
  const e = saved.t;

  // A new event's first save hasn't landed: its key can't read team requests yet (never "wrong key").
  if (!signups.ready) {
    return (
      <Screen className="pt-4">
        <Text variant="muted" role="status" aria-live="polite">
          {teamSignupsWaitLine(event.save)}
        </Text>
      </Screen>
    );
  }

  if (!state.admin) {
    return (
      <Screen className="pt-4">
        <Text variant="muted" aria-live="polite">
          {state.notDirector || state.problem ? state.problem : TEAM_SIGNUP_WORDS.loading}
        </Text>
      </Screen>
    );
  }

  const view = teamSignupsView(e, state.admin);
  const say = (change: TeamChange) => setSaid(change.ok ? null : change.message);
  const apply = (fn: (x: TeamEvent) => TeamEvent) => event.apply(fn);
  const share = async () => setSaid(await shareTeamLink(shareSheet, teamLinks(e.id, saved.key).signup));
  /** Save on the open form: once the database took it, the tab says so (the controller read the list again). */
  const saveCorrection = async () => {
    const name = correction ? cleanName(correction.draft.teamName) : "";
    if ((await corrector.save()) === "saved") setSaid(savedLine(name));
  };
  const editing: TeamEditing = {
    corrector,
    correction,
    open: (requestId) => {
      const r = state.admin?.requests.find((x) => x.id === requestId);
      if (r) corrector.open(r.id, teamDraft(r));
    },
    onSave: () => void saveCorrection(),
  };

  const toggle = async () => {
    if (toggling) return;
    setToggling(true);
    try {
      say(await signups.toggle());
    } finally {
      setToggling(false);
    }
  };

  return (
    <Screen className="pt-4">
      <Card>
        <CardHeader>
          <Text variant="label" className="text-muted-foreground">
            {TEAM_SIGNUP_WORDS.label}
          </Text>
        </CardHeader>
        <CardContent className="gap-3">
          <Button
            variant={view.open ? "default" : "outline"}
            accessibilityRole="switch"
            accessibilityState={{ checked: view.open, disabled: toggling }}
            aria-checked={view.open}
            disabled={toggling}
            onPress={() => void toggle()}
          >
            <Text>{view.toggleLabel}</Text>
          </Button>
          <Button variant="outline" onPress={() => void share()}>
            <Text>{TEAM_SIGNUP_WORDS.share}</Text>
          </Button>
          <Text variant="muted">{view.help}</Text>
          {view.cancelledNote ? <Text className="text-small font-semibold text-status-caution">{view.cancelledNote}</Text> : null}
        </CardContent>
      </Card>

      {said || state.problem ? (
        <View className="gap-1" role="status" aria-live="polite" accessibilityLiveRegion="polite">
          {state.problem ? <Text variant="muted">{state.problem}</Text> : null}
          {said ? <Text className={cn("text-small font-semibold", shareTone(said) === "ok" ? "text-status-ok" : "text-status-caution")}>{said}</Text> : null}
        </View>
      ) : null}

      <View className="gap-3">
        {/* The heading role sits on the accessible wrapper: VoiceOver reads only the wrapper. */}
        <View ref={target("asking")} tabIndex={-1} accessible role="heading" aria-level={2}>
          <Text variant="h2" role={undefined} aria-level={undefined}>
            {view.askingHeading}
          </Text>
        </View>
        {view.empty ? <Text variant="muted">{view.empty}</Text> : null}
        {view.asking.map((card) => (
          <RequestCard
            key={card.id}
            card={card}
            busy={state.busy === card.id}
            onAdd={
              card.canAdd
                ? () => {
                    focusNext("asking");
                    void signups.add(e, card.id, apply).then(say);
                  }
                : null
            }
            onDecline={() => {
              focusNext("asking");
              void signups.decline(card.id).then(say);
            }}
            editing={editing}
          />
        ))}
        {view.addedLine ? <Text variant="muted">{view.addedLine}</Text> : null}
      </View>

      {view.declinedHeading ? (
        <Card>
          <Pressable
            role="button"
            accessibilityRole="button"
            accessibilityState={{ expanded: declinedOpen }}
            onPress={() => setDeclinedOpen((x) => !x)}
            className="min-h-11 flex-row items-center justify-between px-4"
          >
            <Text className="font-semibold">{view.declinedHeading}</Text>
            <Text variant="muted">{declinedOpen ? "Hide" : "Show"}</Text>
          </Pressable>
          {declinedOpen ? (
            <CardContent className="gap-4">
              <Text variant="muted">{TEAM_SIGNUP_WORDS.declinedNote}</Text>
              {view.declined.map((row) => (
                <View key={row.id} className={cn("gap-1 border-t border-border pt-3")} aria-label={`${row.teamName} (declined)`}>
                  <View className="flex-row items-center justify-between gap-3">
                    <Text className="flex-1 font-semibold">{row.teamName}</Text>
                    {correction?.id === row.id ? null : <EditButton id={row.id} teamName={row.teamName} editing={editing} />}
                    {row.canRestore ? (
                      <Button size="sm" variant="outline" disabled={state.busy === row.id} onPress={() => {
                          focusNext("asking");
                          void signups.restore(e, row.id).then(say);
                        }}>
                        <Text>{TEAM_SIGNUP_WORDS.restore}</Text>
                      </Button>
                    ) : null}
                  </View>
                  <Text variant="muted">{row.rosterLine}</Text>
                  <Text variant="muted">{row.contactLine}</Text>
                  {correction?.id === row.id ? <TeamRequestEditForm teamName={row.teamName} state={correction} corrector={corrector} onSave={editing.onSave} /> : null}
                </View>
              ))}
            </CardContent>
          ) : null}
        </Card>
      ) : null}
    </Screen>
  );
}
