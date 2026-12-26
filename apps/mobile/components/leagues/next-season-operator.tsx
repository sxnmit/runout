// Start next season on the phone, the operator's side (docs/decisions/0048-next-season.md): a
// card on a season that has started, and the picker the next-season screen draws: last season's
// teams and players, all ticked, for the operator to untick who isn't coming back. The new season
// gets last season's settings as they are; only its name, first night and league night are asked.
// The picker has no state of its own (the screen holds it), so Node tests press it.
import { router, type Href } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { CheckRow } from "@/components/account/parts";
import { Badge } from "@/components/finder/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { copyText } from "@/lib/copy-text";
import { CARRY_WORDS, pickNewCodes, pickProblems, pickSummary, playerIn, teamIn, togglePlayer, toggleTeam, type CarryPick, type CarryTeam } from "@runout/domain/league-carry";
import { runNextPath, WEEKDAYS, type CarryView, type NewCaptainCode } from "./operator";
import { Choice, Field, Said } from "./parts";
import { dayLabel } from "./view";

/** On a season that has started: the way to its next season. */
export function StartNextCard({ leagueId, seasonId }: { leagueId: string; seasonId: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{CARRY_WORDS.title}</CardTitle>
        <CardDescription>{CARRY_WORDS.intro}</CardDescription>
      </CardHeader>
      <CardFooter>
        <Button onPress={() => router.push(runNextPath(leagueId, seasonId) as Href)}>
          <Text>{CARRY_WORDS.title}</Text>
        </Button>
      </CardFooter>
    </Card>
  );
}

export type NextForm = { name: string; startsOn: string; weekday: string };

const SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export function NextSeasonPicker(p: {
  view: CarryView;
  pick: CarryPick;
  form: NextForm;
  errors: Record<string, string>;
  busy: boolean;
  onPick(pick: CarryPick): void;
  onForm(form: NextForm): void;
  onSend(): void;
}) {
  const { view, pick, form, errors } = p;
  const problems = pickProblems(pick, view.teams);
  const newCodes = pickNewCodes(pick, view.teams);
  const division = (t: CarryTeam) => view.divisions.find((d) => d.id === t.divisionId)?.name ?? "";
  const day = Number(form.weekday);
  return (
    <View className="gap-4">
      <Card>
        <CardHeader>
          <CardTitle>The new season</CardTitle>
          <CardDescription>{`From ${view.from.name}. ${CARRY_WORDS.settingsKept}`}</CardDescription>
        </CardHeader>
        <CardContent className="gap-3">
          <Field label="New season name" value={form.name} maxLength={80} onChangeText={(name) => p.onForm({ ...form, name })} error={errors.name ?? null} />
          <Field label="First night on or after" value={form.startsOn} onChangeText={(startsOn) => p.onForm({ ...form, startsOn })} placeholder="2027-04-06" autoCapitalize="none" hint={/^\d{4}-\d{2}-\d{2}$/.test(form.startsOn) ? `The first ${WEEKDAYS[day] ?? ""} on or after ${dayLabel(form.startsOn)}.` : "A date like 2027-04-06."} />
          <View className="gap-1">
            <Text variant="label">League night</Text>
            <Choice label="League night" options={SHORT_DAYS.map((d, i) => ({ key: String(i), label: d }))} value={form.weekday} onChange={(weekday) => p.onForm({ ...form, weekday })} />
          </View>
        </CardContent>
      </Card>

      <View className="gap-3">
        <Text variant="h2">Who comes back</Text>
        {view.teams.length === 0 ? <Text variant="muted">{CARRY_WORDS.noTeams}</Text> : null}
        {view.teams.map((t) => {
          const coming = teamIn(pick, t);
          const problem = problems.find((x) => x.teamId === t.id)?.message ?? null;
          const newCode = newCodes.find((x) => x.teamId === t.id)?.message ?? null;
          return (
            <Card key={t.id} className={coming ? "border-primary" : "opacity-70"} aria-label={t.name}>
              <CardContent className="gap-1 pt-3">
                <CheckRow checked={coming} disabled={t.withdrawn || p.busy} onChange={() => p.onPick(toggleTeam(pick, t))} problem={problem}>
                  <View className="flex-row flex-wrap items-center gap-2">
                    <Text className="text-body font-semibold">{t.name}</Text>
                    {division(t) ? (
                      <Badge variant="outline">
                        <Text>{division(t)}</Text>
                      </Badge>
                    ) : null}
                  </View>
                </CheckRow>
                {t.withdrawn ? (
                  <Text variant="caption" className="pl-9">
                    {CARRY_WORDS.withdrawn}
                  </Text>
                ) : (
                  <View className="pl-9">
                    {t.players.map((pl) => (
                      <CheckRow key={pl.id} checked={playerIn(pick, t, pl)} disabled={!coming || !pl.onRecord || p.busy} onChange={() => p.onPick(togglePlayer(pick, t, pl))}>
                        <View className="flex-row flex-wrap items-center gap-2">
                          <Text className={pl.onRecord ? "text-body" : "text-body text-muted-foreground line-through"}>{pl.name}</Text>
                          {pl.role === "captain" ? (
                            <Badge variant="ok">
                              <Text>Captain</Text>
                            </Badge>
                          ) : null}
                        </View>
                        {!pl.onRecord ? <Text variant="caption">{CARRY_WORDS.offRecord}</Text> : null}
                      </CheckRow>
                    ))}
                  </View>
                )}
                {newCode ? (
                  <Text variant="small" className="pl-9 text-accent">
                    {newCode}
                  </Text>
                ) : null}
              </CardContent>
            </Card>
          );
        })}
      </View>

      <Card>
        <CardHeader>
          <CardTitle>{pickSummary(pick, view.teams)}</CardTitle>
          <CardDescription>{newCodes.length > 0 ? `${CARRY_WORDS.newCodes(newCodes.length)} ${CARRY_WORDS.captainsKeep}` : CARRY_WORDS.captainsKeep}</CardDescription>
        </CardHeader>
        {errors[""] ? (
          <CardContent>
            <Said text={errors[""]} tone="error" />
          </CardContent>
        ) : null}
        <CardFooter>
          <Button disabled={problems.length > 0 || p.busy || !form.name.trim()} aria-busy={p.busy} onPress={p.onSend}>
            <Text>{p.busy ? "Starting" : CARRY_WORDS.title}</Text>
          </Button>
        </CardFooter>
      </Card>
    </View>
  );
}

/** The new captain codes from Start next season, shown this once; nothing keeps them on this phone. */
export function NewCaptainCodesCard({ codes, onDone }: { codes: NewCaptainCode[]; onDone(): void }) {
  const [said, setSaid] = useState<string | null>(null);
  return (
    <Card aria-label="New captain codes">
      <CardHeader>
        <CardTitle>New captain codes</CardTitle>
        <CardDescription>{CARRY_WORDS.codesShown}</CardDescription>
      </CardHeader>
      <CardContent className="gap-3">
        {codes.map((c) => (
          <View key={c.teamId} className="gap-1 rounded-control border border-border p-3">
            <Text className="font-semibold">{c.name}</Text>
            <Text selectable aria-label={`Captain code for ${c.name}`} className="font-semibold">
              {c.code}
            </Text>
            <Button size="sm" variant="outline" onPress={async () => setSaid((await copyText(c.code)) === "copied" ? `${c.name}'s captain code copied.` : "Couldn't copy. Press and hold the code to copy it.")}>
              <Text>{`Copy ${c.name}'s code`}</Text>
            </Button>
          </View>
        ))}
        <Said text={said} />
      </CardContent>
      <CardFooter>
        <Button onPress={onDone}>
          <Text>Done</Text>
        </Button>
      </CardFooter>
    </Card>
  );
}
