// The league operator's cards on the phone (docs/decisions/0043-league-operator-on-phone.md),
// the web's operator screen in phone form: a season's status buttons and settings, divisions,
// teams (with a team made for a captain), each league night and match, the league's hall and
// the league itself. Every card gets `send`, which runs one operator step (operator.ts
// runStep with this phone's device key), and shows that step's result inside itself, under the
// button that was pressed. A step that can't be undone asks once more first; the first press
// sends nothing. Teams show names and player counts only, never a roster (D-P07). A team's New
// captain code (decision 0048 D-N03) is shown on its row this once and kept nowhere.

import { useState } from "react";
import { Pressable, Share, View } from "react-native";
import { Badge } from "@/components/finder/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { copyText } from "@/lib/copy-text";
import { CARRY_WORDS } from "@runout/domain/league-carry";
import { inviteLink } from "./invite.ts";
import { joinLinkMessage, shareJoinLink } from "./join-link-share.ts";
import {
  ACTION_LABELS,
  CONFIRM,
  GAME_TYPES,
  LIMITS,
  PLAYOFF_SIZES,
  WEEKDAYS,
  dateProblem,
  fixtureButtons,
  fixtureLabel,
  hallNote,
  nameProblem,
  placeLine,
  resultStep,
  seasonActions,
  seasonBody,
  seasonErrors,
  seasonLine,
  settingUp,
  teamsByDivision,
  type HallState,
  type SeasonAction,
  type SeasonForm,
  type Step,
  type StepOutcome,
} from "./operator.ts";
import { Choice, Field, Said } from "./parts.tsx";
import { Reveal } from "./reveal-view.tsx";
import type { Fixture, LeagueSeason, NewTeamReply, PublicLeague, Season } from "./types.ts";
import { dayLabel, STATUS_WORDS } from "./view.ts";

export type Send = (step: Step) => Promise<StepOutcome>;
type Note = { tone: "info" | "error"; text: string } | null;

const noteOf = (out: StepOutcome): NonNullable<Note> => (out.ok ? { tone: "info", text: out.said } : { tone: "error", text: out.message });
const danger = (a: SeasonAction) => a === "cancel" || a === "delete";

/** A card's result, drawn inside that card under its buttons. */
function CardNote({ note }: { note: Note }) {
  return note ? (
    <CardContent>
      <Said text={note.text} tone={note.tone} />
    </CardContent>
  ) : null;
}

// ---- a season -------------------------------------------------------------------------------

/** The season's status, settings and next steps, in the web's order and words. */
export function SeasonCard({ season, send, onEdit }: { season: Season; send: Send; onEdit(): void }) {
  const [asking, setAsking] = useState<SeasonAction | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const go = async (a: Exclude<SeasonAction, "edit">) => {
    setBusy(true);
    setNote(null);
    const out = await send({ kind: "season", seasonId: season.id, action: a });
    setBusy(false);
    setAsking(null);
    setNote(noteOf(out));
  };
  const press = (a: SeasonAction) => {
    setNote(null);
    if (a === "edit") return onEdit();
    if (CONFIRM[a]) return setAsking(a);
    void go(a);
  };
  return (
    <Card>
      <CardHeader>
        <View className="flex-row items-center justify-between gap-2">
          <CardTitle className="flex-1">{season.name}</CardTitle>
          <Badge variant={season.status === "running" || season.status === "playoffs" ? "ok" : "outline"}>
            <Text>{STATUS_WORDS[season.status]}</Text>
          </Badge>
        </View>
        <CardDescription>{seasonLine(season)}</CardDescription>
      </CardHeader>
      {asking ? (
        <CardContent>
          <Reveal className="gap-2">
            <Text variant="small">{CONFIRM[asking]}</Text>
            <View className="flex-row flex-wrap gap-2">
              <Button variant={danger(asking) ? "destructive" : "default"} size="sm" disabled={busy} aria-busy={busy} onPress={() => void go(asking as Exclude<SeasonAction, "edit">)}>
                <Text>{busy ? "Sending" : ACTION_LABELS[asking]}</Text>
              </Button>
              <Button variant="ghost" size="sm" disabled={busy} onPress={() => setAsking(null)}>
                <Text>Not now</Text>
              </Button>
            </View>
          </Reveal>
        </CardContent>
      ) : (
        <CardFooter className="flex-wrap">
          {seasonActions(season).map((a) => (
            <Button key={a} size="sm" variant={a === "start" || a === "open" ? "default" : "outline"} disabled={busy} onPress={() => press(a)}>
              <Text className={danger(a) ? "text-status-danger" : undefined}>{ACTION_LABELS[a]}</Text>
            </Button>
          ))}
        </CardFooter>
      )}
      <CardNote note={note} />
    </Card>
  );
}

const SHORT_DAYS = WEEKDAYS.map((d) => d.slice(0, 3));

/** The season settings form (a new season, or a season in setup). The server checks every range again. */
export function SeasonEditor({ title, start, onSave, onCancel }: { title: string; start: SeasonForm; onSave(body: Extract<ReturnType<typeof seasonBody>, { ok: true }>["body"]): Promise<StepOutcome>; onCancel(): void }) {
  const [f, setF] = useState<SeasonForm>(start);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: keyof SeasonForm) => (v: string) => setF((old) => ({ ...old, [k]: v }));
  const num = (k: keyof SeasonForm, label: string) => (
    <View className="min-w-32 flex-1">
      <Field label={label} value={f[k]} onChangeText={set(k)} keyboardType="number-pad" inputMode="numeric" maxLength={3} error={errors[k]} />
    </View>
  );
  const save = async () => {
    const b = seasonBody(f);
    if (!b.ok) return setErrors(b.fields);
    setBusy(true);
    setErrors({});
    const out = await onSave(b.body);
    setBusy(false);
    if (!out.ok) setErrors(seasonErrors(out));
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>Teams play each other on one night a week. You can change these until the season starts.</CardDescription>
      </CardHeader>
      <CardContent className="gap-4">
        <Field label="Season name" value={f.name} onChangeText={set("name")} maxLength={LIMITS.nameMax} placeholder="Winter 2027" error={errors.name} />
        <View className="gap-1">
          <Text variant="label">Game</Text>
          <Choice label="Game" options={GAME_TYPES.map((g) => ({ key: g, label: g }))} value={f.gameType} onChange={set("gameType")} />
        </View>
        <View className="gap-1">
          <Text variant="label">League night</Text>
          <Choice label="League night" options={SHORT_DAYS.map((d, i) => ({ key: String(i), label: d }))} value={f.weekday} onChange={set("weekday")} />
        </View>
        <Field label="First night on or after" value={f.startsOn} onChangeText={set("startsOn")} placeholder="2027-01-12" hint="Year, month, day: 2027-01-12." error={errors.startsOn} />
        <View className="flex-row flex-wrap gap-3">
          {num("gamesPerMatch", "Games per match")}
          {num("rounds", "Times each pair meets")}
        </View>
        <View className="flex-row flex-wrap gap-3">
          {num("rosterMin", "Fewest players")}
          {num("rosterMax", "Most players")}
        </View>
        <View className="gap-1">
          <Text variant="label">Playoff teams per division</Text>
          <Choice label="Playoff teams per division" options={PLAYOFF_SIZES.map((n) => ({ key: String(n), label: n === 0 ? "None" : String(n) }))} value={f.playoffTeams} onChange={set("playoffTeams")} />
        </View>
        <View className="flex-row flex-wrap gap-3">
          {num("pointsWin", "Points for a win")}
          {num("pointsTie", "For a tie")}
          {num("pointsLoss", "For a loss")}
        </View>
        <Field label="Nights off (holidays)" value={f.skipDates} onChangeText={set("skipDates")} placeholder="2027-02-16, 2027-04-06" error={errors.skipDates} />
        <Said text={errors[""] ?? errors.gameType ?? errors.weekday ?? errors.playoffTeams ?? null} tone="error" />
      </CardContent>
      <CardFooter className="flex-wrap">
        <Button disabled={busy} aria-busy={busy} onPress={() => void save()}>
          <Text>{busy ? "Saving" : "Save season"}</Text>
        </Button>
        <Button variant="ghost" disabled={busy} onPress={onCancel}>
          <Text>Cancel</Text>
        </Button>
      </CardFooter>
    </Card>
  );
}

// ---- divisions ------------------------------------------------------------------------------

export function DivisionsCard({ season, send }: { season: LeagueSeason; send: Send }) {
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const editable = settingUp(season);
  const run = async (step: Step, after?: () => void) => {
    setBusy(true);
    setNote(null);
    const out = await send(step);
    setBusy(false);
    setNote(noteOf(out));
    if (out.ok) after?.();
  };
  const add = () => {
    const why = nameProblem(name, "division");
    if (why) return setNote({ tone: "error", text: why });
    void run({ kind: "add-division", seasonId: season.id, name, sort: season.divisions.length }, () => setName(""));
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Divisions</CardTitle>
        {season.divisions.length === 0 ? <CardDescription>No divisions yet. A season needs at least one before teams can join.</CardDescription> : null}
      </CardHeader>
      <CardContent className="gap-2">
        {[...season.divisions]
          .sort((a, b) => a.sort - b.sort)
          .map((d) =>
            renaming === d.id ? (
              <View key={d.id} className="gap-2 border-b border-border pb-3">
                <Field label="Division name" value={newName} onChangeText={setNewName} maxLength={LIMITS.nameMax} />
                <View className="flex-row flex-wrap gap-2">
                  <Button size="sm" disabled={busy} onPress={() => void run({ kind: "rename-division", seasonId: season.id, divisionId: d.id, name: newName }, () => setRenaming(null))}>
                    <Text>Save</Text>
                  </Button>
                  <Button size="sm" variant="ghost" disabled={busy} onPress={() => setRenaming(null)}>
                    <Text>Cancel</Text>
                  </Button>
                </View>
              </View>
            ) : (
              <View key={d.id} className="min-h-11 flex-row flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
                <View className="flex-1">
                  <Text className="font-semibold">{d.name}</Text>
                  <Text variant="caption">{d.teams === 1 ? "1 team" : `${d.teams} teams`}</Text>
                </View>
                {editable ? (
                  <View className="flex-row gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onPress={() => {
                        setRenaming(d.id);
                        setNewName(d.name);
                      }}
                    >
                      <Text>Rename</Text>
                    </Button>
                    {d.teams === 0 ? (
                      <Button size="sm" variant="outline" disabled={busy} onPress={() => void run({ kind: "delete-division", seasonId: season.id, divisionId: d.id })}>
                        <Text className="text-status-danger">Delete</Text>
                      </Button>
                    ) : null}
                  </View>
                ) : null}
              </View>
            ),
          )}
        {editable ? (
          <View className="gap-2 pt-2">
            <Field label="New division" value={name} onChangeText={setName} maxLength={LIMITS.nameMax} placeholder="Division A" />
            <Button variant="outline" disabled={busy || !name.trim()} onPress={add}>
              <Text>Add division</Text>
            </Button>
          </View>
        ) : null}
      </CardContent>
      <CardNote note={note} />
    </Card>
  );
}

// ---- teams ----------------------------------------------------------------------------------

/** The season's teams by division: move one before the start, remove one before it, withdraw one after. */
export function TeamsCard({ season, send }: { season: LeagueSeason; send: Send }) {
  const [asking, setAsking] = useState<string | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  // New captain code (decision 0048 D-N03): the team asked about, then the code shown this once.
  const [renewing, setRenewing] = useState<string | null>(null);
  const [fresh, setFresh] = useState<{ teamId: string; name: string; code: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const locked = !settingUp(season);
  const over = season.status === "done" || season.status === "cancelled";
  const run = async (step: Step) => {
    setBusy(true);
    setNote(null);
    const out = await send(step);
    setBusy(false);
    setAsking(null);
    setMoving(null);
    setNote(noteOf(out));
  };
  const renew = async (t: { id: string; name: string }) => {
    setBusy(true);
    setNote(null);
    setFresh(null);
    const out = await send({ kind: "new-captain-code", seasonId: season.id, teamId: t.id, teamName: t.name });
    setBusy(false);
    setRenewing(null);
    const code = out.ok ? (out.data as { captainCode?: unknown } | null)?.captainCode : null;
    if (out.ok && typeof code === "string" && code) setFresh({ teamId: t.id, name: t.name, code });
    else setNote(out.ok ? { tone: "error", text: "The server didn't send a new code. Try again." } : noteOf(out));
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Teams</CardTitle>
        <CardDescription>
          {season.teams.length === 0
            ? "No teams yet."
            : season.status === "open"
              ? "Captains can also make their own team from the league page."
              : `${season.teams.filter((t) => !t.withdrawn).length} teams in play.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="gap-4">
        {teamsByDivision(season).map(({ d, teams }) =>
          teams.length === 0 ? null : (
            <View key={d.id} className="gap-2">
              <Text variant="caption">{d.name}</Text>
              {teams.map((t) => (
                <View key={t.id} className="gap-2 border-b border-border pb-3">
                  <View className="min-h-11 flex-row items-center justify-between gap-2">
                    <View className="flex-1">
                      <Text className="font-semibold">{t.name}</Text>
                      <Text variant="caption">{t.players === 1 ? "1 player" : `${t.players} players`}</Text>
                    </View>
                    {t.withdrawn ? (
                      <Badge variant="caution">
                        <Text>Withdrawn</Text>
                      </Badge>
                    ) : null}
                  </View>
                  {fresh?.teamId === t.id ? <NewCaptainCodeShown name={fresh.name} code={fresh.code} onDone={() => setFresh(null)} /> : null}
                  {!t.withdrawn && !over ? (
                    renewing === t.id ? (
                      <Reveal className="gap-2">
                        <Text variant="small">{CARRY_WORDS.operatorAsk(t.name)}</Text>
                        <View className="flex-row flex-wrap gap-2">
                          <Button size="sm" disabled={busy} aria-busy={busy} onPress={() => void renew(t)}>
                            <Text>Make a new code</Text>
                          </Button>
                          <Button size="sm" variant="ghost" disabled={busy} onPress={() => setRenewing(null)}>
                            <Text>Keep the code</Text>
                          </Button>
                        </View>
                      </Reveal>
                    ) : asking === t.id ? (
                      <Reveal className="gap-2">
                        <Text variant="small">{locked ? `${t.name}'s matches left to play become forfeits.` : `${t.name} and its roster are removed.`}</Text>
                        <View className="flex-row flex-wrap gap-2">
                          <Button size="sm" variant="destructive" disabled={busy} aria-busy={busy} onPress={() => void run({ kind: "withdraw-team", seasonId: season.id, teamId: t.id, teamName: t.name, locked })}>
                            <Text>{locked ? `Withdraw ${t.name}` : `Remove ${t.name}`}</Text>
                          </Button>
                          <Button size="sm" variant="ghost" disabled={busy} onPress={() => setAsking(null)}>
                            <Text>Keep</Text>
                          </Button>
                        </View>
                      </Reveal>
                    ) : moving === t.id ? (
                      <View className="gap-2">
                        <Choice
                          label={`Move ${t.name} to a division`}
                          options={teamsByDivision(season).map((x) => ({ key: x.d.id, label: x.d.name }))}
                          value={t.divisionId}
                          onChange={(divisionId) => (divisionId === t.divisionId ? undefined : void run({ kind: "move-team", seasonId: season.id, teamId: t.id, teamName: t.name, divisionId }))}
                        />
                        <Button size="sm" variant="ghost" disabled={busy} onPress={() => setMoving(null)}>
                          <Text>Cancel</Text>
                        </Button>
                      </View>
                    ) : (
                      <View className="flex-row flex-wrap gap-2">
                        {!locked && season.divisions.length > 1 ? (
                          <Button size="sm" variant="outline" disabled={busy} onPress={() => setMoving(t.id)}>
                            <Text>Move division</Text>
                          </Button>
                        ) : null}
                        <Button size="sm" variant="outline" disabled={busy} onPress={() => setRenewing(t.id)}>
                          <Text>New captain code</Text>
                        </Button>
                        <Button size="sm" variant="outline" disabled={busy} onPress={() => setAsking(t.id)}>
                          <Text className="text-status-danger">{locked ? "Withdraw" : "Remove"}</Text>
                        </Button>
                      </View>
                    )
                  ) : null}
                </View>
              ))}
            </View>
          ),
        )}
      </CardContent>
      <CardNote note={note} />
    </Card>
  );
}

/** The operator's new captain code for one team, shown this once with Copy and Done; kept nowhere on this phone. */
function NewCaptainCodeShown({ name, code, onDone }: { name: string; code: string; onDone(): void }) {
  const [copied, setCopied] = useState<string | null>(null);
  return (
    <View className="gap-2 rounded-control border border-border p-3" role="status" aria-label="New captain code">
      <Text variant="small">{CARRY_WORDS.operatorShown(name)}</Text>
      <Text selectable aria-label={`New captain code for ${name}`} className="font-semibold">
        {code}
      </Text>
      <View className="flex-row flex-wrap gap-2">
        <Button size="sm" variant="outline" onPress={async () => setCopied((await copyText(code)) === "copied" ? `${name}'s captain code copied.` : "Couldn't copy. Press and hold the code to copy it.")}>
          <Text>Copy the code</Text>
        </Button>
        <Button size="sm" variant="ghost" onPress={onDone}>
          <Text>Done</Text>
        </Button>
      </View>
      <Said text={copied} />
    </View>
  );
}

type CaptainBody = { name: string; divisionId: string; captain: { name: string; phone: string; email?: string } };

/**
 * A team made for a captain while the season takes teams. The codes are shown this once, to
 * pass on, and kept nowhere on this phone: the operator isn't the team's captain.
 */
export function TeamForCaptain({
  season,
  make,
  made,
  onMade,
}: {
  season: LeagueSeason;
  make(body: CaptainBody): Promise<StepOutcome<NewTeamReply>>;
  /** The codes shown once, held by the screen so a failed reload after this can't lose them. */
  made: NewTeamReply | null;
  onMade(made: NewTeamReply | null): void;
}) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: "", divisionId: season.divisions[0]?.id ?? "", captain: "", phone: "", email: "" });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const setMade = onMade;
  const set = (k: keyof typeof f) => (v: string) => setF((old) => ({ ...old, [k]: v }));
  if (season.status !== "open" || season.divisions.length === 0) return null;
  const send = async () => {
    const why = nameProblem(f.name, "team") ?? (f.captain.trim() ? null : "Enter the captain's name.") ?? (f.phone.trim() ? null : "Enter the captain's phone so you can reach them.");
    if (why) return setNote({ tone: "error", text: why });
    setBusy(true);
    setNote(null);
    const email = f.email.trim();
    const out = await make({ name: f.name.trim(), divisionId: f.divisionId, captain: { name: f.captain.trim(), phone: f.phone.trim(), ...(email ? { email } : {}) } });
    setBusy(false);
    setNote(noteOf(out));
    if (out.ok) {
      setMade(out.data);
      setOpen(false);
      setF((old) => ({ ...old, name: "", captain: "", phone: "", email: "" }));
    }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Add a team for a captain</CardTitle>
        <CardDescription>The captain&apos;s phone and email stay private to you. The league page shows only names.</CardDescription>
      </CardHeader>
      {made ? <MadeCodes made={made} onClose={() => setMade(null)} /> : null}
      {open ? (
        <CardContent className="gap-3">
          <Field label="Team name" value={f.name} onChangeText={set("name")} maxLength={LIMITS.nameMax} />
          {season.divisions.length > 1 ? (
            <View className="gap-1">
              <Text variant="label">Division</Text>
              <Choice label="Division" options={season.divisions.map((d) => ({ key: d.id, label: d.name }))} value={f.divisionId} onChange={set("divisionId")} />
            </View>
          ) : null}
          <Field label="Captain's name" value={f.captain} onChangeText={set("captain")} autoComplete="off" />
          <Field label="Captain's phone" value={f.phone} onChangeText={set("phone")} keyboardType="phone-pad" autoComplete="off" />
          <Field label="Captain's email (optional)" value={f.email} onChangeText={set("email")} keyboardType="email-address" autoCapitalize="none" autoComplete="off" />
          <View className="flex-row flex-wrap gap-2">
            <Button disabled={busy} aria-busy={busy} onPress={() => void send()}>
              <Text>{busy ? "Making the team" : "Make the team"}</Text>
            </Button>
            <Button variant="ghost" disabled={busy} onPress={() => setOpen(false)}>
              <Text>Cancel</Text>
            </Button>
          </View>
        </CardContent>
      ) : (
        <CardFooter>
          <Button variant="outline" onPress={() => setOpen(true)}>
            <Text>Add a team</Text>
          </Button>
        </CardFooter>
      )}
      <CardNote note={note} />
    </Card>
  );
}

/**
 * The codes card on its own, for when the season can't be shown (its reload failed): the codes
 * were shown once and must not go before the operator taps Done.
 */
export function CaptainCodesCard({ made, onClose }: { made: NewTeamReply; onClose(): void }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Team made</CardTitle>
      </CardHeader>
      <MadeCodes made={made} onClose={onClose} />
    </Card>
  );
}

/** The new team's captain code and join link, shown this once. */
function MadeCodes({ made, onClose }: { made: NewTeamReply; onClose(): void }) {
  const [said, setSaid] = useState<string | null>(null);
  const link = inviteLink(made.joinCode);
  return (
    <CardContent className="gap-2 rounded-control border border-border py-3">
      <Text className="font-semibold">{`${made.team.name}: shown this once`}</Text>
      <Text variant="small">The captain code runs the team: roster and results. Keep it private and pass it to the captain.</Text>
      <Text selectable aria-label="Captain code" className="font-semibold">
        {made.captainCode}
      </Text>
      <Text variant="small">Players join with this link.</Text>
      <Text selectable variant="small" className="text-primary">
        {link}
      </Text>
      <View className="flex-row flex-wrap gap-2">
        <Button size="sm" variant="outline" onPress={async () => setSaid(await shareJoinLink(() => Share.share(joinLinkMessage(made.team.name, link)), link, copyText))}>
          <Text>Share the join link</Text>
        </Button>
        <Button size="sm" variant="ghost" onPress={onClose}>
          <Text>Done</Text>
        </Button>
      </View>
      <Said text={said} />
    </CardContent>
  );
}

// ---- schedule and results -------------------------------------------------------------------

/** "Move this night": to a new date, or postponed with a date to come. */
export function NightTools({ seasonId, date, send }: { seasonId: string; date: string; send: Send }) {
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState(date);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const run = async (target: string | null) => {
    if (target !== null) {
      const why = dateProblem(target);
      if (why) return setNote({ tone: "error", text: why });
      if (target.trim() === date) return setNote({ tone: "error", text: "Pick a different date." });
    }
    setBusy(true);
    setNote(null);
    const out = await send({ kind: "move-night", seasonId, date, to: target === null ? null : target.trim() });
    setBusy(false);
    setNote(noteOf(out));
    if (out.ok) setOpen(false);
  };
  return (
    <View className="gap-2">
      {open ? (
        <Reveal className="gap-2">
          <Field label="New date" value={to} onChangeText={setTo} placeholder="2027-01-19" hint="Every match left that night moves." />
          <View className="flex-row flex-wrap gap-2">
            <Button size="sm" disabled={busy} onPress={() => void run(to)}>
              <Text>Move</Text>
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onPress={() => void run(null)}>
              <Text>Postpone, date to come</Text>
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onPress={() => setOpen(false)}>
              <Text>Cancel</Text>
            </Button>
          </View>
        </Reveal>
      ) : (
        <Button size="sm" variant="outline" className="self-start" onPress={() => setOpen(true)}>
          <Text>Move this night</Text>
        </Button>
      )}
      <Said text={note?.text ?? null} tone={note?.tone} />
    </View>
  );
}

const BUTTON_WORDS = { confirm: "Confirm result", date: "New date", postpone: "Postpone", forfeit: "Record a forfeit" } as const;

/** One match's operator tools: confirm, enter or correct the result, a new date, postpone, a forfeit. */
export function FixtureTools({ season, f, send }: { season: Season; f: Fixture; send: Send }) {
  const [mode, setMode] = useState<null | "result" | "date" | "forfeit">(null);
  const [home, setHome] = useState(f.result ? String(f.result.homeGames) : "");
  const [away, setAway] = useState(f.result ? String(f.result.awayGames) : "");
  const [date, setDate] = useState(f.playDate);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const label = fixtureLabel(f);
  const run = async (step: Step) => {
    setBusy(true);
    setNote(null);
    const out = await send(step);
    setBusy(false);
    setNote(noteOf(out));
    if (out.ok) setMode(null);
  };
  const buttons = fixtureButtons(f, season);
  if (buttons.length === 0) return null;
  let body: React.ReactNode;
  if (mode === "result") {
    body = (
      <Reveal className="gap-2">
        <Text variant="caption">{`Games won by each side, ${season.gamesPerMatch} in all. Your result counts as confirmed.`}</Text>
        <View className="flex-row gap-3">
          <View className="flex-1">
            <Field label={f.home.name} value={home} onChangeText={setHome} keyboardType="number-pad" inputMode="numeric" maxLength={2} />
          </View>
          <View className="flex-1">
            <Field label={f.away?.name ?? ""} value={away} onChangeText={setAway} keyboardType="number-pad" inputMode="numeric" maxLength={2} />
          </View>
        </View>
        <View className="flex-row flex-wrap gap-2">
          <Button
            size="sm"
            disabled={busy}
            aria-busy={busy}
            onPress={() => {
              const s = resultStep(season.id, f, season.gamesPerMatch, home, away);
              if (!s.ok) return setNote({ tone: "error", text: s.message });
              void run(s.step);
            }}
          >
            <Text>{f.result ? "Save correction" : "Save result"}</Text>
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onPress={() => setMode(null)}>
            <Text>Cancel</Text>
          </Button>
        </View>
      </Reveal>
    );
  } else if (mode === "date") {
    body = (
      <Reveal className="gap-2">
        <Field label="New date" value={date} onChangeText={setDate} placeholder="2027-01-19" />
        <View className="flex-row flex-wrap gap-2">
          <Button
            size="sm"
            disabled={busy}
            onPress={() => {
              const why = dateProblem(date);
              if (why) return setNote({ tone: "error", text: why });
              void run({ kind: "fixture-date", seasonId: season.id, fixtureId: f.id, label, date });
            }}
          >
            <Text>Move</Text>
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onPress={() => setMode(null)}>
            <Text>Cancel</Text>
          </Button>
        </View>
      </Reveal>
    );
  } else if (mode === "forfeit") {
    body = (
      <Reveal className="gap-2">
        <Text variant="small">Which team forfeits? The other wins every game. You can correct it later.</Text>
        <View className="flex-row flex-wrap gap-2">
          <Button size="sm" variant="destructive" disabled={busy} onPress={() => void run({ kind: "forfeit", seasonId: season.id, fixtureId: f.id, winner: "away", loser: f.home.name })}>
            <Text>{`${f.home.name} forfeits`}</Text>
          </Button>
          <Button size="sm" variant="destructive" disabled={busy} onPress={() => void run({ kind: "forfeit", seasonId: season.id, fixtureId: f.id, winner: "home", loser: f.away?.name ?? "" })}>
            <Text>{`${f.away?.name ?? ""} forfeits`}</Text>
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onPress={() => setMode(null)}>
            <Text>Cancel</Text>
          </Button>
        </View>
      </Reveal>
    );
  } else {
    body = (
      <View className="flex-row flex-wrap gap-2">
        {buttons.map((b) =>
          b === "result" ? (
            <Button key={b} size="sm" variant="outline" disabled={busy} onPress={() => setMode("result")}>
              <Text>{f.result ? "Correct result" : "Enter result"}</Text>
            </Button>
          ) : b === "confirm" ? (
            <Button key={b} size="sm" disabled={busy} onPress={() => void run({ kind: "confirm", seasonId: season.id, fixtureId: f.id })}>
              <Text>{BUTTON_WORDS.confirm}</Text>
            </Button>
          ) : b === "postpone" ? (
            <Button key={b} size="sm" variant="outline" disabled={busy} onPress={() => void run({ kind: "postpone", seasonId: season.id, fixtureId: f.id, label })}>
              <Text>{BUTTON_WORDS.postpone}</Text>
            </Button>
          ) : (
            <Button key={b} size="sm" variant="outline" disabled={busy} onPress={() => setMode(b)}>
              <Text>{BUTTON_WORDS[b]}</Text>
            </Button>
          ),
        )}
      </View>
    );
  }
  return (
    <View className="gap-2">
      {body}
      <Said text={note?.text ?? null} tone={note?.tone} />
    </View>
  );
}

const STATUS_TAG: Partial<Record<Fixture["status"], string>> = { postponed: "Postponed", forfeit: "Forfeit", cancelled: "Cancelled" };
const RESULT_TAG = { entered: "Waiting to be confirmed", confirmed: "Confirmed", disputed: "Disputed" } as const;

/** One match on the operator's schedule: who plays, the score and its state, and its tools. */
export function MatchRow({ season, f, send }: { season: Season; f: Fixture; send: Send }) {
  const title = f.away === null ? `${f.home.name}: bye` : `${f.home.name} vs ${f.away.name}`;
  const score = f.result ? `${f.result.homeGames} to ${f.result.awayGames}` : "";
  const tag = STATUS_TAG[f.status] ?? (f.result && f.away ? RESULT_TAG[f.result.state] : "");
  const moved = f.status === "scheduled" ? dayLabel(f.playDate) : "";
  return (
    <View className="gap-2 border-b border-border py-3">
      <View accessible aria-label={[title, score, tag].filter(Boolean).join(", ")} className="flex-row items-center justify-between gap-3">
        <View className="flex-1 gap-0.5">
          <Text className="text-body font-semibold">{title}</Text>
          {tag ? <Text variant="caption" className={f.result?.state === "disputed" ? "text-status-caution" : undefined}>{tag}</Text> : moved ? <Text variant="caption">{moved}</Text> : null}
        </View>
        {score ? <Text className="text-subhead font-semibold">{score}</Text> : null}
      </View>
      <FixtureTools season={season} f={f} send={send} />
    </View>
  );
}

// ---- the league -----------------------------------------------------------------------------

/** The league's hall: the hall now, the places the signed-in operator can pick, and clearing it. */
export function HallCard({ state, archived, onPick, onClear }: { state: HallState | null; archived: boolean; onPick(venueId: string): Promise<StepOutcome>; onClear(): Promise<StepOutcome> }) {
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const current = state?.current ?? null;
  const choice = picked ?? (current && state?.choices?.some((c) => c.id === current.id) ? current.id : null);
  const run = async (work: () => Promise<StepOutcome>) => {
    setBusy(true);
    setNote(null);
    const out = await work();
    setBusy(false);
    setNote(noteOf(out));
    if (out.ok) setPicked(null);
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Hall</CardTitle>
        <CardDescription>{state ? (current ? placeLine(current) : "No hall picked") : "Loading the hall"}</CardDescription>
      </CardHeader>
      <CardContent className="gap-3">
        {state ? <Text variant="small">{hallNote(current)}</Text> : null}
        {state?.choices && state.choices.length > 0 && !archived ? (
          <View className="gap-2" role="radiogroup" aria-label="Pick the league's hall">
            {state.choices.map((c) => (
              <Pressable
                key={c.id}
                role="radio"
                aria-checked={choice === c.id}
                onPress={() => setPicked(c.id)}
                className={`min-h-11 flex-row items-center justify-between gap-2 rounded-control border px-3 py-2 ${choice === c.id ? "border-primary bg-accent" : "border-border"}`}
              >
                <Text className="flex-1">{placeLine(c)}</Text>
                <Text variant="caption">{c.listed ? "In Leagues near you" : "Page hidden"}</Text>
              </Pressable>
            ))}
          </View>
        ) : state?.choices && !archived ? (
          <Text variant="muted">You don&apos;t own or work at a hall on Runout yet. Add one in the venue finder first.</Text>
        ) : null}
        <Said text={state?.problem ?? null} tone="error" />
      </CardContent>
      {!archived && state ? (
        <CardFooter className="flex-wrap">
          {state.choices ? (
            <Button disabled={busy || !choice || choice === current?.id} onPress={() => choice && void run(() => onPick(choice))}>
              <Text>Use this hall</Text>
            </Button>
          ) : null}
          {current ? (
            <Button variant="outline" disabled={busy} onPress={() => void run(onClear)}>
              <Text>Clear the hall</Text>
            </Button>
          ) : null}
        </CardFooter>
      ) : null}
      <CardNote note={note} />
    </Card>
  );
}

/** The league itself: rename, archive or bring back, delete (asked once more; only a league that never started). */
export function LeagueCard({ league, send, onDeleted }: { league: PublicLeague; send: Send; onDeleted(): void }) {
  const [name, setName] = useState(league.name);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const run = async (step: Step) => {
    setBusy(true);
    setNote(null);
    const out = await send(step);
    setBusy(false);
    setAsking(false);
    setNote(noteOf(out));
    if (out.ok && step.kind === "delete-league") onDeleted();
  };
  const clean = name.trim();
  return (
    <Card>
      <CardHeader>
        <CardTitle>League</CardTitle>
        <CardDescription>{league.archived ? "Archived. Bring it back to change anything." : "Archive a league you're done with; its seasons stay readable."}</CardDescription>
      </CardHeader>
      <CardContent className="gap-3">
        <Field label="Name" value={name} onChangeText={setName} maxLength={LIMITS.nameMax} />
        {asking ? (
          <Reveal className="gap-2">
            <Text variant="small">{`Delete ${league.name}? Only a league whose seasons never started can be deleted; otherwise archive it.`}</Text>
            <View className="flex-row flex-wrap gap-2">
              <Button size="sm" variant="destructive" disabled={busy} aria-busy={busy} onPress={() => void run({ kind: "delete-league" })}>
                <Text>Delete league</Text>
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onPress={() => setAsking(false)}>
                <Text>Keep it</Text>
              </Button>
            </View>
          </Reveal>
        ) : null}
      </CardContent>
      {asking ? null : (
        <CardFooter className="flex-wrap">
          <Button size="sm" variant="outline" disabled={busy || !clean || clean === league.name} onPress={() => void run({ kind: "rename", name: clean })}>
            <Text>Rename</Text>
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onPress={() => void run({ kind: "archive", archived: !league.archived })}>
            <Text>{league.archived ? "Bring it back" : "Archive"}</Text>
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onPress={() => setAsking(true)}>
            <Text className="text-status-danger">Delete league</Text>
          </Button>
        </CardFooter>
      )}
      <CardNote note={note} />
    </Card>
  );
}

/** The device key stopped working (D-P05): get keys back, or forget the league here. */
export function KeyStopped({ onRecover, onForget }: { onRecover(): void; onForget(): void }) {
  return (
    <Card role="alert">
      <CardHeader>
        <CardTitle>This phone can&apos;t run this league now</CardTitle>
        <CardDescription>Its key stopped working: the phone was removed from your account, or got its keys again. Nothing was changed.</CardDescription>
      </CardHeader>
      <CardFooter className="flex-wrap">
        <Button onPress={onRecover}>
          <Text>Get my events back</Text>
        </Button>
        <Button variant="ghost" onPress={onForget}>
          <Text>Forget it on this phone</Text>
        </Button>
      </CardFooter>
    </Card>
  );
}
