// DMS7 Teams tab: the web team director's Teams tab (Add a team, the spots line, one card per team
// with its roster, SL, private line, what's paid and owed, and its buttons) and its team form.
// Every word, order, check and step comes from components/director/team/team-view.ts (the
// domain's own rules); the copy changes only through the open event's apply, so each tap saves
// like any other change (offline too) and Undo takes it back. Money is only recorded here: a
// deposit or balance is a note that it was taken at the hall.
// Contract: apps/mobile/tests/dms7-contract.md.
import { secureRandom } from "@runout/domain/random";
import type { Team, TeamEvent } from "@runout/domain/teams";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useOpenDirectorEvent } from "@/components/director/event-context";
import { FORM_LABELS, blankDraft, draftFrom, formStep, slText, teamForm, teamsTab, type TeamCard, type TeamDraft, type TeamStep } from "@/components/director/team/team-view";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

type Apply = (step: TeamStep) => Promise<string | null>;

const TONE: Record<TeamCard["tone"], string> = {
  ok: "border-status-ok text-status-ok",
  win: "border-status-live text-status-live",
  warn: "border-status-caution text-status-caution",
  none: "border-border text-muted-foreground",
};

export default function TeamsTabScreen() {
  const event = useOpenDirectorEvent<TeamEvent>();
  // "closed", "new", or the id of the team being edited.
  const [form, setForm] = useState<string>("closed");
  const [note, setNote] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const e = event.saved?.t;
  if (!e) return null;
  const tab = teamsTab(e);

  const apply: Apply = async (step) => {
    const done = await event.apply(step);
    return done.ok ? null : done.message;
  };

  if (form !== "closed") {
    const editing = form === "new" ? null : (e.teams.find((t) => t.id === form) ?? null);
    return (
      <Screen className="pt-4">
        {note ? (
          <Text role="status" variant="muted">
            {note}
          </Text>
        ) : null}
        <TeamFormCard key={form} e={e} editing={editing} apply={apply} onDone={() => setForm("closed")} />
      </Screen>
    );
  }

  const tap = async (step: TeamStep) => setProblem(await apply(step));

  return (
    <Screen className="pt-4">
      {tab.canAdd ? (
        <Button
          onPress={() => {
            setProblem(null);
            setNote(tab.fullNote);
            setForm("new");
          }}
        >
          <Text>{tab.addLabel}</Text>
        </Button>
      ) : null}
      <Text variant="muted">{tab.spotsLine}</Text>
      {problem ? (
        <Text role="alert" className="text-small font-semibold text-status-caution">
          {problem}
        </Text>
      ) : null}
      {tab.emptyLine ? <Text variant="muted">{tab.emptyLine}</Text> : null}
      {tab.cards.map((card) => (
        <TeamCardView
          key={card.id}
          card={card}
          onEdit={() => {
            setProblem(null);
            setNote(null);
            setForm(card.id);
          }}
          onTap={(step) => void tap(step)}
        />
      ))}
    </Screen>
  );
}

function TeamCardView({ card, onEdit, onTap }: { card: TeamCard; onEdit: () => void; onTap: (step: TeamStep) => void }) {
  return (
    <Card aria-label={card.name} className={cn(card.withdrawn && "opacity-60")}>
      <CardHeader className="flex-row items-start justify-between gap-3">
        <CardTitle className="flex-1">{card.name}</CardTitle>
        <View className={cn("rounded-control border px-2 py-0.5", TONE[card.tone])}>
          <Text className={cn("text-caption font-semibold", TONE[card.tone])}>{card.statusLabel}</Text>
        </View>
      </CardHeader>
      <CardContent className="gap-3">
        <View className="flex-row flex-wrap gap-2" aria-label={`Players, combined skill level ${card.slTotal}`}>
          {card.roster.map((p) => (
            <View key={p.name} className="flex-row gap-1 rounded-control border border-border px-2 py-1">
              <Text className="text-small">{p.name}</Text>
              <Text className="text-small font-semibold">{p.sl}</Text>
            </View>
          ))}
          <View className="flex-row gap-1 rounded-control bg-secondary px-2 py-1">
            <Text className="text-small">{FORM_LABELS.sl}</Text>
            <Text className="text-small font-semibold">{card.slTotal}</Text>
          </View>
        </View>
        {card.privateLine ? <Text variant="muted">{card.privateLine}</Text> : null}
        <View className="flex-row items-baseline justify-between gap-3">
          <Text className="text-small">{card.paidLine}</Text>
          {card.owesLine ? <Text className="text-small font-semibold text-status-caution">{card.owesLine}</Text> : null}
        </View>
        <View className="flex-row flex-wrap gap-2">
          {card.actions.map((a) => {
            const step = a.step;
            const primary = a.id === "deposit" || a.id === "balance";
            return (
              <Button
                key={a.id}
                size="sm"
                variant={primary ? "default" : a.danger ? "destructive" : "outline"}
                onPress={() => (step ? onTap(step) : onEdit())}
                aria-label={`${a.label}, ${card.name}`}
              >
                <Text>{a.label}</Text>
              </Button>
            );
          })}
        </View>
      </CardContent>
    </Card>
  );
}

function Field({ id, label, value, onChange, words }: { id: string; label: string; value: string; onChange: (s: string) => void; words?: boolean }) {
  const labelId = `team-form-${id}`;
  return (
    <View className="flex-1 gap-1.5">
      <Text variant="label" nativeID={labelId}>
        {label}
      </Text>
      <Input value={value} onChangeText={onChange} autoComplete="off" autoCorrect={false} autoCapitalize={words ? "words" : "sentences"} aria-labelledby={labelId} />
    </View>
  );
}

/** The web's TeamForm: the draft, the SL total against the cap, the pay choice for a new team, the first problem once tried. */
function TeamFormCard({ e, editing, apply, onDone }: { e: TeamEvent; editing: Team | null; apply: Apply; onDone: () => void }) {
  const [d, setD] = useState<TeamDraft>(() => (editing ? draftFrom(editing) : blankDraft(e.teamSize)));
  const [pay, setPay] = useState(0);
  const [tried, setTried] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const view = teamForm(e, d, editing, tried);

  const setPlayer = (i: number, patch: Partial<{ name: string; sl: string }>) => setD({ ...d, players: d.players.map((p, j) => (j === i ? { ...p, ...patch } : p)) });

  const submit = async () => {
    if (busy) return;
    setTried(true);
    setRefused(null);
    const s = formStep(e, d, editing, pay, secureRandom);
    if (!s.ok) return;
    setBusy(true);
    const no = await apply(s.step);
    setBusy(false);
    if (no) return setRefused(no);
    onDone();
  };

  const shown = view.shownError ?? refused;

  return (
    <Card aria-label={view.heading}>
      <CardHeader>
        <CardTitle>{view.heading}</CardTitle>
      </CardHeader>
      <CardContent className="gap-4">
        <Field id="name" label={FORM_LABELS.name} value={d.name} onChange={(name) => setD({ ...d, name })} words />
        {d.players.map((p, i) => (
          <View key={i} className="flex-row items-end gap-3">
            <Field id={`player-${i}`} label={FORM_LABELS.player(i)} value={p.name} onChange={(name) => setPlayer(i, { name })} words />
            <View className="w-16 gap-1.5">
              <Text variant="label" nativeID={`team-form-sl-${i}`}>
                {FORM_LABELS.sl}
              </Text>
              <Input
                value={p.sl}
                onChangeText={(typed) => setPlayer(i, { sl: slText(typed) })}
                keyboardType="number-pad"
                maxLength={1}
                aria-labelledby={`team-form-sl-${i}`}
                accessibilityHint={`${FORM_LABELS.player(i)} skill level, 1 to 9`}
              />
            </View>
          </View>
        ))}
        <View role="status" className="flex-row items-baseline justify-between gap-3">
          <Text className="text-small">{FORM_LABELS.total}</Text>
          <Text className={cn("font-semibold", view.over && "text-status-caution")}>{view.totalLine}</Text>
        </View>
        <Field id="captain" label={FORM_LABELS.captain} value={d.captain} onChange={(captain) => setD({ ...d, captain })} words />
        <Field id="contact" label={FORM_LABELS.contact} value={d.contact} onChange={(contact) => setD({ ...d, contact })} />
        <Field id="notes" label={FORM_LABELS.notes} value={d.notes} onChange={(notes) => setD({ ...d, notes })} />
        {view.payOptions ? (
          <View className="gap-1.5">
            <Text variant="label">{FORM_LABELS.paid}</Text>
            <View role="radiogroup" aria-label={FORM_LABELS.paid} className="flex-row rounded-control border border-border bg-card p-1">
              {view.payOptions.map((o) => {
                const on = pay === o.value;
                return (
                  <Pressable
                    key={o.label}
                    role="radio"
                    aria-checked={on}
                    onPress={() => setPay(o.value)}
                    className={cn("min-h-11 flex-1 items-center justify-center rounded-control px-1", on && "bg-primary")}
                  >
                    <Text className={cn("text-small font-semibold", on ? "text-primary-foreground" : "text-muted-foreground")} numberOfLines={1}>
                      {o.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}
        {shown ? (
          <Text role="alert" className="text-small font-semibold text-status-caution">
            {shown}
          </Text>
        ) : null}
        <View className="flex-row flex-wrap gap-2">
          <Button disabled={busy} onPress={() => void submit()}>
            <Text>{view.submit}</Text>
          </Button>
          <Button variant="outline" onPress={onDone}>
            <Text>{FORM_LABELS.cancel}</Text>
          </Button>
        </View>
      </CardContent>
    </Card>
  );
}
