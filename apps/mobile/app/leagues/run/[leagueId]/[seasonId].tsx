// /leagues/run/<league>/<season>: running one season from the phone (docs/decisions/0043).
// Setup: the season's status buttons and settings, divisions, teams and a team made for a
// captain. Once it starts, Schedule (each league night and match with the operator's tools),
// Standings and Playoffs. Every change goes with this phone's device key for the league
// (use-operator.ts); the reads are the public ones players see, with no key.
import { Link, useLocalSearchParams, type Href } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { appLeagueDeps } from "@/components/leagues/app-deps";
import { leagueCalls } from "@/components/leagues/calls";
import { nightMovable, nights, runLeaguePath, runStep, seasonForm, seasonPlayed, teamForCaptain, type Step } from "@/components/leagues/operator";
import { gateScreen } from "@/components/leagues/operator-gate";
import { StartNextCard } from "@/components/leagues/next-season-operator";
import { CARRY_WORDS, carryFromRefusal } from "@runout/domain/league-carry";
import { CaptainCodesCard, DivisionsCard, MatchRow, NightTools, SeasonCard, SeasonEditor, TeamForCaptain, TeamsCard } from "@/components/leagues/operator-tools";
import { Choice, Notice, Said } from "@/components/leagues/parts";
import { PlayoffsTab } from "@/components/leagues/playoffs-tab";
import { StandingsTable } from "@/components/leagues/standings-table";
import type { LeagueSeason, NewTeamReply, PublicLeague, ScheduleView, StandingsView } from "@/components/leagues/types";
import { useLoad } from "@/components/leagues/use-load";
import { useOperatorKey } from "@/components/leagues/use-operator";
import { seasonPath } from "@/components/leagues/view";

type Tab = "setup" | "schedule" | "standings" | "playoffs";
type Page = { league: PublicLeague; season: LeagueSeason; schedule: ScheduleView | null; standings: StandingsView | null };

export default function RunSeason() {
  const { leagueId = "", seasonId = "", made } = useLocalSearchParams<{ leagueId: string; seasonId: string; made?: string }>();
  const { access, forget } = useOperatorKey(leagueId);
  const key = access.state === "ready" ? access.key : null;
  const [stopped, setStopped] = useState(false);
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState<Tab | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  // Start next season lands here with how many teams came (next.tsx); the words are this app's own.
  const [said, setSaid] = useState<{ tone: "info" | "error"; text: string } | null>(typeof made === "string" && /^\d{1,3}$/.test(made) ? { tone: "info", text: CARRY_WORDS.done(Number(made)) } : null);
  // A team made for a captain: its codes are shown once, so they stay here even if the reload fails.
  const [codes, setCodes] = useState<NewTeamReply | null>(null);
  const { load, again } = useLoad<Page | null>(async () => {
    if (!key) return { ok: true, data: null };
    const calls = leagueCalls(appLeagueDeps().api);
    const league = await calls.league(leagueId);
    if (!league.ok) return league;
    const season = league.data.league.seasons.find((s) => s.id === seasonId);
    if (!season) return { ok: false, message: "This season isn't in the league any more.", code: "not-found" };
    if (!seasonPlayed(season)) return { ok: true, data: { league: league.data.league, season, schedule: null, standings: null } };
    const [schedule, standings] = await Promise.all([calls.schedule(leagueId, seasonId), calls.standings(leagueId, seasonId)]);
    if (!schedule.ok) return schedule;
    return { ok: true, data: { league: league.data.league, season, schedule: schedule.data, standings: standings.ok ? standings.data : null } };
  }, [leagueId, seasonId, key]);

  const send = useCallback(
    async (step: Step) => {
      if (!key) return { ok: false as const, message: "This phone doesn't run this league.", field: null, code: "no-key" };
      const out = await runStep(appLeagueDeps().api, leagueId, key, step);
      if (!out.ok && out.code === "wrong-key") setStopped(true);
      // A new captain code changes nothing on the list, and a read again that failed would take the
      // Teams card, and the code it shows this once, off the screen.
      if (out.ok && step.kind !== "new-captain-code") again();
      return out;
    },
    [key, leagueId, again],
  );

  const gate = gateScreen(access, stopped, forget);
  if (gate) return gate;
  if (load.state === "loading" || (load.state === "ready" && load.data === null)) return <Screen><Notice title="Loading the season" /></Screen>;
  if (load.state === "failed") {
    return (
      <Screen>
        <Text variant="h1">Run your league</Text>
        {codes ? <CaptainCodesCard made={codes} onClose={() => setCodes(null)} /> : null}
        <Notice title={load.code === "not-found" ? "This season isn't on Runout any more" : "Couldn't load the season"} text={load.message} onRetry={load.code === "not-found" ? undefined : again} />
        <Link href={runLeaguePath(leagueId) as Href} className="min-h-11 py-2 text-body text-primary">
          Back to the league
        </Link>
      </Screen>
    );
  }
  const { league, season, schedule, standings } = load.data as Page;
  const played = seasonPlayed(season);
  const hasPlayoffs = season.status === "playoffs" || season.status === "done" || season.playoffTeams > 0;
  const tabs = [
    { key: "setup" as const, label: "Setup" },
    ...(played ? [{ key: "schedule" as const, label: "Schedule" }, { key: "standings" as const, label: "Standings" }] : []),
    ...(played && hasPlayoffs ? [{ key: "playoffs" as const, label: "Playoffs" }] : []),
  ];
  const shown: Tab = tab && tabs.some((t) => t.key === tab) ? tab : played && season.status !== "done" ? "schedule" : "setup";
  const divisions = standings?.divisions ?? [];
  const divisionId = picked && divisions.some((d) => d.id === picked) ? picked : (divisions[0]?.id ?? "");

  return (
    <Screen>
      <View className="gap-1">
        <Link href={runLeaguePath(leagueId) as Href} className="min-h-11 py-2 text-small font-semibold text-primary">
          {league.name}
        </Link>
        <Text variant="h1">{season.name}</Text>
        <Link href={seasonPath(leagueId, seasonId) as Href} className="min-h-11 py-2 text-small text-primary">
          See it as players do
        </Link>
      </View>
      {league.archived ? <Notice title="This league is archived" text="Bring it back on the league page to change anything." /> : null}
      {!league.archived && carryFromRefusal(season.status) === null ? <StartNextCard leagueId={leagueId} seasonId={seasonId} /> : null}
      {tabs.length > 1 ? <Choice<Tab> label="Season tools" options={tabs} value={shown} onChange={setTab} /> : null}

      {shown === "setup" ? (
        <View className="gap-4">
          {editing ? (
            <SeasonEditor
              title="Season settings"
              start={seasonForm(season)}
              onCancel={() => setEditing(false)}
              onSave={async (body) => {
                const out = await send({ kind: "edit-season", seasonId, body });
                if (out.ok) {
                  setEditing(false);
                  setSaid({ tone: "info", text: out.said });
                }
                return out;
              }}
            />
          ) : (
            <SeasonCard season={season} send={send} onEdit={() => setEditing(true)} />
          )}
          <Said text={said?.text ?? null} tone={said?.tone} />
          <DivisionsCard season={season} send={send} />
          <TeamsCard season={season} send={send} />
          <TeamForCaptain
            season={season}
            made={codes}
            onMade={setCodes}
            make={async (body) => {
              const out = await teamForCaptain(appLeagueDeps().api, leagueId, seasonId, body);
              if (out.ok) again();
              return out;
            }}
          />
        </View>
      ) : null}

      {shown === "schedule" && schedule ? (
        <View className="gap-4">
          {season.status === "running" ? <RemakeSchedule seasonId={seasonId} send={send} /> : null}
          {schedule.fixtures.length === 0 ? <Notice title="No matches yet" /> : null}
          {nights(schedule.fixtures).map((n) => (
            <Card key={n.key}>
              <CardHeader>
                <CardTitle>{n.title}</CardTitle>
              </CardHeader>
              <CardContent className="gap-1">
                {nightMovable(season, schedule.fixtures, n.playDate) ? <NightTools seasonId={seasonId} date={n.playDate} send={send} /> : null}
                {n.fixtures.map((f) => (
                  <MatchRow key={f.id} season={schedule.season} f={f} send={send} />
                ))}
              </CardContent>
            </Card>
          ))}
        </View>
      ) : null}

      {shown === "standings" ? (
        standings ? (
          <View className="gap-3">
            {divisions.length > 1 ? <Choice label="Division" options={divisions.map((d) => ({ key: d.id, label: d.name }))} value={divisionId} onChange={setPicked} /> : null}
            <StandingsTable view={standings} divisionId={divisionId} />
          </View>
        ) : (
          <Notice title="Couldn't load the standings" onRetry={again} />
        )
      ) : null}

      {shown === "playoffs" && schedule ? (
        <View className="gap-4">
          {season.status === "running" || season.status === "playoffs" ? <SeasonCard season={season} send={send} onEdit={() => setEditing(true)} /> : null}
          <PlayoffsTab leagueId={leagueId} seasonId={seasonId} fixtures={schedule.fixtures} />
        </View>
      ) : null}
    </Screen>
  );
}

/** "Make the schedule again": the server refuses it once any result is in. Asked once more first. */
function RemakeSchedule({ seasonId, send }: { seasonId: string; send: (step: Step) => Promise<{ ok: boolean; message?: string; said?: string }> }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  return (
    <View className="gap-2">
      {asking ? (
        <View className="gap-2">
          <Text variant="small">Making the schedule again replaces every match. It works only before any result is in.</Text>
          <View className="flex-row flex-wrap gap-2">
            <Button
              size="sm"
              disabled={busy}
              onPress={async () => {
                setBusy(true);
                const out = await send({ kind: "remake-schedule", seasonId });
                setBusy(false);
                setAsking(false);
                setNote(out.ok ? { tone: "info", text: out.said ?? "" } : { tone: "error", text: out.message ?? "" });
              }}
            >
              <Text>Make it again</Text>
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onPress={() => setAsking(false)}>
              <Text>Not now</Text>
            </Button>
          </View>
        </View>
      ) : (
        <Button size="sm" variant="outline" className="self-start" onPress={() => setAsking(true)}>
          <Text>Make the schedule again</Text>
        </Button>
      )}
      <Said text={note?.text ?? null} tone={note?.tone} />
    </View>
  );
}
