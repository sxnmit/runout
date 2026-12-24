// /leagues/team/<league>/<season>/<team>: one team's page. Everyone sees its matches and the
// next one; with the captain code on this phone, the roster and the result tools; with a
// leave code, a way to leave. PL8 (tests/pl8-contract.md, lines 4, 5, 6, 9).
import { Link, router, useLocalSearchParams, type Href } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { appLeagueDeps } from "@/components/leagues/app-deps";
import { leagueCalls, leaveTeam, saveCaptainCode, sendResult, type FixtureRef } from "@/components/leagues/calls";
import type { TeamCode } from "@/components/leagues/codes";
import { Field, Notice, Said } from "@/components/leagues/parts";
import { ResultForm } from "@/components/leagues/result-form";
import { ScheduleList } from "@/components/leagues/schedule-list";
import type { Fixture, ScheduleView, TeamView } from "@/components/leagues/types";
import { useLoad } from "@/components/leagues/use-load";
import { localToday, matchLine, resultActions, seasonPath, teamMatches, RESULT_WORDS } from "@/components/leagues/view";

type TeamPage = { schedule: ScheduleView; held: TeamCode | null; roster: TeamView | null };

export default function TeamScreen() {
  const { leagueId = "", seasonId = "", teamId = "" } = useLocalSearchParams<{ leagueId: string; seasonId: string; teamId: string }>();
  const ref = { leagueId, seasonId, teamId };
  const deps = appLeagueDeps();
  const { load, again } = useLoad<TeamPage>(async () => {
    const [schedule, held] = await Promise.all([leagueCalls(deps.api).schedule(leagueId, seasonId), deps.codes.get(teamId)]);
    if (!schedule.ok) return schedule;
    // The roster is for the captain: only a captain code (or the operator key) reads it.
    const team = held?.captainCode ? await leagueCalls(deps.api).team({ leagueId, seasonId, teamId }, held.captainCode) : null;
    return { ok: true, data: { schedule: schedule.data, held, roster: team?.ok ? team.data.team : null } };
  }, [leagueId, seasonId, teamId]);

  if (load.state === "loading") return <Screen><Notice title="Loading the team" /></Screen>;
  if (load.state === "failed") {
    return (
      <Screen>
        <Text variant="h1">Team</Text>
        <Notice title={load.code === "not-found" ? "This team's season isn't on Runout" : "Couldn't load the team"} text={load.message} onRetry={load.code === "not-found" ? undefined : again} />
      </Screen>
    );
  }
  const { schedule, held, roster } = load.data;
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

      <View className="gap-2">
        <Text variant="h2">Matches</Text>
        <ScheduleList fixtures={schedule.fixtures} teamId={teamId} today={localToday()} />
      </View>

      {captain && held?.captainCode ? <ResultTools fixtures={mine} schedule={schedule} teamId={teamId} captainCode={held.captainCode} onChanged={again} /> : null}

      {roster ? (
        <Card>
          <CardHeader>
            <CardTitle>Roster</CardTitle>
          </CardHeader>
          <CardContent className="gap-1">
            {roster.roster.map((p) => (
              <View key={p.id} className="min-h-11 flex-row items-center justify-between">
                <Text>{p.name}</Text>
                {p.role === "captain" ? <Text variant="caption">Captain</Text> : null}
              </View>
            ))}
          </CardContent>
        </Card>
      ) : null}

      {captain ? null : <CaptainCode teamRef={{ ...ref, teamName: name }} onSaved={again} />}
      {held?.leaveCode ? <Leave teamRef={ref} name={name} /> : null}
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

/** Leaving takes a second tap, since only the captain can put you back. */
function Leave({ teamRef, name }: { teamRef: { leagueId: string; seasonId: string; teamId: string }; name: string }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const leave = async () => {
    setBusy(true);
    const out = await leaveTeam(appLeagueDeps(), teamRef);
    setBusy(false);
    if (out.ok) return router.replace("/leagues" as Href);
    setError(out.message);
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Leave the team</CardTitle>
        <CardDescription>{asking ? `Leave ${name}? To come back you need a new invite from your captain.` : "Take yourself off this team's roster."}</CardDescription>
      </CardHeader>
      {error ? (
        <CardContent>
          <Said text={error} tone="error" />
        </CardContent>
      ) : null}
      <CardFooter className="flex-wrap">
        {asking ? (
          <>
            <Button variant="destructive" onPress={leave} disabled={busy} aria-busy={busy}>
              <Text>{busy ? "Leaving" : `Leave ${name}`}</Text>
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
          </>
        ) : (
          <Button variant="outline" onPress={() => setAsking(true)}>
            <Text>Leave the team</Text>
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}
