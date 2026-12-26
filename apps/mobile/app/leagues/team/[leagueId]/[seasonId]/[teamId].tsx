// /leagues/team/<league>/<season>/<team>: one team's page. Everyone sees its matches and the
// next one; with the captain code on this phone, the roster and the result tools; with a
// leave code, a way to leave. PL8 (tests/pl8-contract.md, lines 4, 5, 6, 9). Captains also get
// the captain's tools (components/leagues/captain-tools.tsx): rename, join link, roles,
// remove a player, withdraw.
import { Link, router, useLocalSearchParams, type Href } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { appLeagueDeps } from "@/components/leagues/app-deps";
import { leagueCalls, leaveTeam, saveCaptainCode, sendResult, type FixtureRef } from "@/components/leagues/calls";
import { captainState, leavePlayer, leaveWords, type CaptainState } from "@/components/leagues/captain";
import { CaptainTools } from "@/components/leagues/captain-tools";
import type { TeamCode } from "@/components/leagues/codes";
import { Field, Notice, Said } from "@/components/leagues/parts";
import { Reveal } from "@/components/leagues/reveal-view";
import { ResultForm } from "@/components/leagues/result-form";
import { ScheduleList } from "@/components/leagues/schedule-list";
import type { Fixture, ScheduleView } from "@/components/leagues/types";
import { useCaptainEdits } from "@/components/leagues/use-captain-edits";
import { latestOf, type LaterTeam } from "@/components/leagues/next-season";
import { CARRY_WORDS } from "@runout/domain/league-carry";
import { NextSeasonTeamCard } from "@/components/leagues/next-season-card";
import { useLoad } from "@/components/leagues/use-load";
import { localToday, matchLine, resultActions, seasonPath, teamMatches, RESULT_WORDS } from "@/components/leagues/view";

type TeamPage = { schedule: ScheduleView; held: TeamCode | null; captain: CaptainState; later: LaterTeam | null };

export default function TeamScreen() {
  const { leagueId = "", seasonId = "", teamId = "" } = useLocalSearchParams<{ leagueId: string; seasonId: string; teamId: string }>();
  const ref = { leagueId, seasonId, teamId };
  const deps = appLeagueDeps();
  const { load, again } = useLoad<TeamPage>(async () => {
    const [schedule, held] = await Promise.all([leagueCalls(deps.api).schedule(leagueId, seasonId), deps.codes.get(teamId)]);
    if (!schedule.ok) return schedule;
    // The roster is for the captain: only a captain code (or the operator key) reads it.
    const team = held?.captainCode ? await leagueCalls(deps.api).team({ leagueId, seasonId, teamId }, held.captainCode) : null;
    // Start next season (decision 0048): the same team in a later season opens with this code.
    const later = team?.ok && team.data.as === "captain" ? latestOf(team.data.later) : null;
    return { ok: true, data: { schedule: schedule.data, held, captain: captainState(held, team), later } };
  }, [leagueId, seasonId, teamId]);
  // A captain's change shows at once from the server's answer; the page reads again behind it.
  const edits = useCaptainEdits(load.state === "ready" && load.data.captain.kind === "tools" ? load.data.captain.team : null);

  if (load.state === "loading") return <Screen><Notice title="Loading the team" /></Screen>;
  if (load.state === "failed") {
    return (
      <Screen>
        <Text variant="h1">Team</Text>
        <Notice title={load.code === "not-found" ? "This team's season isn't on Runout" : "Couldn't load the team"} text={load.message} onRetry={load.code === "not-found" ? undefined : again} />
      </Screen>
    );
  }
  const { schedule, held, captain: tools, later } = load.data;
  const roster = tools.kind === "tools" ? (edits.team ?? tools.team) : null;
  const mine = teamMatches(schedule.fixtures, teamId);
  const fromSchedule = mine.map((f) => (f.home.id === teamId ? f.home.name : f.away?.name)).find(Boolean);
  const name = roster?.name ?? fromSchedule ?? held?.teamName ?? "Team";
  const captain = !!held?.captainCode;
  return (
    <Screen>
      <View className="gap-1">
        <Text variant="h1">{name}</Text>
        <Text variant="muted">{`${schedule.season.name} · ${captain ? "You're a captain here" : held ? "You're on this team" : "Team page"}`}</Text>
        <Link href={seasonPath(leagueId, seasonId) as Href} className="min-h-11 py-2 text-body text-primary">
          Season schedule and standings
        </Link>
      </View>

      {later && held ? <NextSeasonTeamCard held={held} later={later} /> : null}

      <View className="gap-2">
        <Text variant="h2">Matches</Text>
        <ScheduleList fixtures={schedule.fixtures} teamId={teamId} today={localToday()} />
      </View>

      {captain && held?.captainCode ? <ResultTools fixtures={mine} schedule={schedule} teamId={teamId} captainCode={held.captainCode} onChanged={again} /> : null}

      {tools.kind === "tools" ? (
        <CaptainTools
          teamRef={ref}
          team={edits.team ?? tools.team}
          seasonStatus={schedule.season.status}
          joinCode={held?.joinCode ?? null}
          myRosterId={held?.rosterId ?? null}
          onChanged={(change) => {
            edits.apply(change);
            again();
          }}
        />
      ) : null}
      {tools.kind === "broken" ? <BrokenCode teamId={teamId} message={tools.message} codeGone={tools.codeGone} onRetry={again} /> : null}

      {captain ? null : <CaptainCode teamRef={{ ...ref, teamName: name }} onSaved={again} />}
      {held?.leaveCode ? <Leave teamRef={ref} name={name} player={leavePlayer(held, roster?.roster ?? null)} /> : null}
    </Screen>
  );
}

/** Enter, confirm or dispute this team's results, by what each match allows (resultActions). */
function ResultTools({ fixtures, schedule, teamId, captainCode, onChanged }: { fixtures: Fixture[]; schedule: ScheduleView; teamId: string; captainCode: string; onChanged(): void }) {
  const deps = appLeagueDeps();
  const [said, setSaid] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const withActions = fixtures.map((f) => ({ f, actions: resultActions(f, schedule.season, teamId, true) })).filter((x) => x.actions.length > 0);
  if (withActions.length === 0) return null;
  const at = (f: Fixture): FixtureRef => ({ leagueId: schedule.season.leagueId, seasonId: schedule.season.id, fixtureId: f.id });
  const answer = async (f: Fixture, how: "confirm" | "dispute") => {
    const calls = leagueCalls(deps.api);
    const r = how === "confirm" ? await calls.confirm(at(f), captainCode) : await calls.dispute(at(f), captainCode);
    setSaid(r.ok ? (how === "confirm" ? "Result confirmed." : "Result disputed. Either captain can enter it again.") : r.message);
    if (r.ok) onChanged();
  };
  return (
    <View className="gap-2">
      <Text variant="h2">Results</Text>
      <Said text={said} />
      {withActions.map(({ f, actions }) => {
        const line = matchLine(f, teamId);
        const disputed = f.result?.state === "disputed";
        return (
          <Card key={f.id}>
            <CardHeader>
              <CardTitle>{`vs ${line.opponent}`}</CardTitle>
              <CardDescription>
                {[line.date, f.result ? `${f.home.name} ${f.result.homeGames}, ${f.away?.name ?? ""} ${f.result.awayGames}` : "", f.result ? RESULT_WORDS[f.result.state] : ""].filter(Boolean).join(" · ")}
              </CardDescription>
            </CardHeader>
            {actions.includes("enter") ? (
              <CardContent>
                {open === f.id ? (
                  <ResultForm
                    fixture={f}
                    gamesPerMatch={schedule.season.gamesPerMatch}
                    disputed={disputed}
                    onSubmit={async (scores) => {
                      const out = await sendResult(deps, at(f), captainCode, scores, disputed);
                      if (!out.ok) return out.message;
                      setOpen(null);
                      setSaid("Result sent. The other captain confirms it, or it counts after 48 hours.");
                      onChanged();
                      return null;
                    }}
                  />
                ) : (
                  <Button variant="outline" onPress={() => setOpen(f.id)}>
                    <Text>{disputed ? "Enter the result again" : "Enter the result"}</Text>
                  </Button>
                )}
              </CardContent>
            ) : null}
            {actions.includes("confirm") ? (
              <CardFooter className="flex-wrap">
                <Button onPress={() => answer(f, "confirm")}>
                  <Text>Confirm</Text>
                </Button>
                <Button variant="outline" onPress={() => answer(f, "dispute")}>
                  <Text>Dispute</Text>
                </Button>
              </CardFooter>
            ) : null}
            {actions.includes("waiting") ? (
              <CardContent>
                <Text variant="muted">You entered this result. Waiting for the other captain to confirm it.</Text>
              </CardContent>
            ) : null}
          </Card>
        );
      })}
    </View>
  );
}

/** The captain code is held but the roster couldn't be read: try again, or forget a code the server no longer takes. */
function BrokenCode({ teamId, message, codeGone, onRetry }: { teamId: string; message: string; codeGone: boolean; onRetry(): void }) {
  const [said, setSaid] = useState<string | null>(null);
  const forget = async () => {
    try {
      await appLeagueDeps().codes.drop(teamId, ["captainCode", "joinCode"]);
      onRetry();
    } catch {
      setSaid("This phone couldn't forget the code. Try again.");
    }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>{"Captain's tools"}</CardTitle>
        <CardDescription aria-live="polite">{message}</CardDescription>
      </CardHeader>
      {said ? (
        <CardContent>
          <Said text={said} tone="error" />
        </CardContent>
      ) : null}
      <CardFooter className="flex-wrap">
        <Button variant="outline" onPress={onRetry}>
          <Text>Try again</Text>
        </Button>
        {codeGone ? (
          <Button variant="ghost" onPress={forget}>
            <Text>Forget this captain code</Text>
          </Button>
        ) : null}
      </CardFooter>
    </Card>
  );
}

/** A captain adds the captain code they were given when the team was made, to run it from this phone. */
function CaptainCode({ teamRef, onSaved }: { teamRef: { leagueId: string; seasonId: string; teamId: string; teamName: string }; onSaved(): void }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const out = await saveCaptainCode(appLeagueDeps(), teamRef, code);
    setBusy(false);
    if (!out.ok) return setError(out.message);
    setCode("");
    setError(null);
    onSaved();
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Captain of this team?</CardTitle>
        <CardDescription>Add your captain code to enter and confirm results here. It stays on this phone.</CardDescription>
      </CardHeader>
      <CardContent>
        <Field label="Captain code" value={code} onChangeText={setCode} error={error} autoCapitalize="none" autoCorrect={false} secureTextEntry />
      </CardContent>
      <CardFooter>
        <Button variant="outline" onPress={save} disabled={busy || !code.trim()} aria-busy={busy}>
          <Text>{busy ? "Checking" : "Add captain code"}</Text>
        </Button>
      </CardFooter>
    </Card>
  );
}

/**
 * Leaving takes a second tap, since only the captain can put the player back. Its words and
 * buttons name the player who joined on this phone, not the person holding it (leaveWords: a
 * shared phone; leavePlayer: the roster's name, else the one saved with the leave code).
 */
/** The kit Button is shrink-0 and nowrap on the web; a Leave button may wrap instead of running past the card. */
const WRAP = "max-w-full shrink whitespace-normal";

function Leave({ teamRef, name, player }: { teamRef: { leagueId: string; seasonId: string; teamId: string }; name: string; player: string | null }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A captain leaving gives the team a new captain code (decision 0048 D-N03) that this phone never
  // sees: it says so until Done, and the captains who stay get the code from the league operator.
  const [codeChanged, setCodeChanged] = useState(false);
  const words = leaveWords(name, player);
  const leave = async () => {
    setBusy(true);
    const out = await leaveTeam(appLeagueDeps(), teamRef);
    setBusy(false);
    if (!out.ok) return setError(out.message);
    if (out.data?.codeChanged) return setCodeChanged(true);
    router.replace("/leagues" as Href);
  };
  if (codeChanged)
    return (
      <Card>
        <CardHeader>
          <CardTitle>Off {name}</CardTitle>
          <CardDescription>{CARRY_WORDS.captainLeft}</CardDescription>
        </CardHeader>
        <CardFooter>
          <Button onPress={() => router.replace("/leagues" as Href)}>
            <Text>Done</Text>
          </Button>
        </CardFooter>
      </Card>
    );
  return (
    <Card>
      <CardHeader>
        <CardTitle>Leave the team</CardTitle>
        <CardDescription>{asking ? words.ask : words.about}</CardDescription>
      </CardHeader>
      {error ? (
        <CardContent>
          <Said text={error} tone="error" />
        </CardContent>
      ) : null}
      <CardFooter className="flex-wrap">
        {asking ? (
          <Reveal className="max-w-full flex-row flex-wrap gap-2">
            <Button variant="destructive" className={WRAP} onPress={leave} disabled={busy} aria-busy={busy}>
              <Text className="text-center">{busy ? words.busy : words.confirm}</Text>
            </Button>
            <Button
              variant="ghost"
              onPress={() => {
                setAsking(false);
                setError(null);
              }}
              disabled={busy}
            >
              <Text>Stay</Text>
            </Button>
          </Reveal>
        ) : (
          <Button variant="outline" className={WRAP} onPress={() => setAsking(true)}>
            <Text className="text-center">{words.open}</Text>
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}
