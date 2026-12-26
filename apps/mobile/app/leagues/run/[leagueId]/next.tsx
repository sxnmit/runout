// /leagues/run/<league>/next?from=<season>: Start next season from the phone
// (docs/decisions/0048-next-season.md). Last season's teams and players, all ticked; the operator
// unticks who isn't coming back and names the new season. Results and standings stay with last
// season, and nobody is sent anything. The read and the step go with this phone's device key for
// the league (use-operator.ts); without one, the gate shows instead and nothing is read.
import { Link, router, useLocalSearchParams, type Href } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { Screen } from "@/components/screen";
import { Text } from "@/components/ui/text";
import { emptyPick, skipBody, suggestedName, suggestedStart, type CarryPick } from "@runout/domain/league-carry";
import { appLeagueDeps } from "@/components/leagues/app-deps";
import { newCaptainCodes, readNextSeason, runSeasonPath, runStep, type CarryReply, type CarryView, type NewCaptainCode } from "@/components/leagues/operator";
import { gateScreen } from "@/components/leagues/operator-gate";
import { NewCaptainCodesCard, NextSeasonPicker, type NextForm } from "@/components/leagues/next-season-operator";
import { Notice } from "@/components/leagues/parts";
import { useLoad } from "@/components/leagues/use-load";
import { useOperatorKey } from "@/components/leagues/use-operator";
import { localToday } from "@/components/leagues/view";

export default function StartNextSeason() {
  const { leagueId = "", from = "" } = useLocalSearchParams<{ leagueId: string; from: string }>();
  const { access, forget } = useOperatorKey(leagueId);
  const key = access.state === "ready" ? access.key : null;
  const [stopped, setStopped] = useState(false);
  const [pick, setPick] = useState<CarryPick>(emptyPick);
  const [form, setForm] = useState<NextForm | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  // New captain codes from the step, shown once here before moving on (never in the address or kept).
  const [made, setMade] = useState<{ path: string; codes: NewCaptainCode[] } | null>(null);
  const { load, again } = useLoad<CarryView | null>(async () => {
    if (!key || !from) return { ok: true, data: null };
    const out = await readNextSeason(appLeagueDeps().api, leagueId, key, from);
    if (!out.ok) {
      if (out.code === "wrong-key") setStopped(true);
      return { ok: false, message: out.message, code: out.code };
    }
    return { ok: true, data: out.data };
  }, [leagueId, from, key]);

  const send = useCallback(
    async (view: CarryView, f: NextForm) => {
      if (!key) return;
      setBusy(true);
      const skip = skipBody(pick, view.teams);
      const out = await runStep<CarryReply>(appLeagueDeps().api, leagueId, key, {
        kind: "next-season",
        seasonId: from,
        body: { name: f.name.trim(), startsOn: f.startsOn.trim(), weekday: Number(f.weekday), skipTeams: skip.teams, skipPlayers: skip.players },
      });
      setBusy(false);
      if (!out.ok) {
        if (out.code === "wrong-key") setStopped(true);
        return setErrors(out.field === "name" ? { name: out.message } : { "": out.message });
      }
      setErrors({});
      const path = `${runSeasonPath(leagueId, out.data.season.id)}?made=${out.data.teams.length}`;
      const codes = newCaptainCodes(out.data);
      if (codes.length > 0) return setMade({ path, codes });
      router.replace(path as Href);
    },
    [key, leagueId, from, pick],
  );

  if (made) {
    return (
      <Screen>
        <Text variant="h1">Next season made</Text>
        <NewCaptainCodesCard codes={made.codes} onDone={() => router.replace(made.path as Href)} />
      </Screen>
    );
  }
  const gate = gateScreen(access, stopped, forget);
  if (gate) return gate;
  if (!from) return <Screen><Notice title="Pick a season first" text="Open the season to start the next one from." /></Screen>;
  if (load.state === "loading" || (load.state === "ready" && load.data === null)) return <Screen><Notice title="Loading last season's teams" /></Screen>;
  if (load.state === "failed") {
    return (
      <Screen>
        <Text variant="h1">Start next season</Text>
        <Notice title="Can't start the next season from here" text={load.message} onRetry={load.code === "refused" ? undefined : again} />
        <Link href={runSeasonPath(leagueId, from) as Href} className="min-h-11 py-2 text-body text-primary">
          Back to the season
        </Link>
      </Screen>
    );
  }
  const view = load.data as CarryView;
  const shown = form ?? { name: suggestedName(view.from.name), startsOn: suggestedStart(localToday()), weekday: String(view.settings.weekday) };
  return (
    <Screen>
      <View className="gap-1">
        <Link href={runSeasonPath(leagueId, from) as Href} className="min-h-11 py-2 text-small font-semibold text-primary">
          {view.from.name}
        </Link>
        <Text variant="h1">Start next season</Text>
        <Text variant="muted">Bring back last season&apos;s teams and players. Results and standings stay with last season. Nobody gets a message.</Text>
      </View>
      <NextSeasonPicker view={view} pick={pick} form={shown} errors={errors} busy={busy} onPick={setPick} onForm={setForm} onSend={() => void send(view, shown)} />
    </Screen>
  );
}
