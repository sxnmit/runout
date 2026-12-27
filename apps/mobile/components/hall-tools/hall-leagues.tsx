// "Leagues listed at your hall" on the phone's hall page editor, below the form: each league that
// names the hall, opening its league page, and Remove behind a confirm sheet that says what
// happens. Drawn only for the hall page's owners (the server's 404 for anyone else draws nothing),
// as on the web's editor. Steps: lib/hall-tools/hall-leagues.ts.
import { router } from "expo-router";
import { View } from "react-native";
import { HALL_LEAGUES_INTRO, HALL_LEAGUES_NONE, leagueTag } from "@runout/api/hall-leagues";
import { Notice, OpenRow, Section } from "@/components/hall-tools/parts";
import { ConfirmSheet } from "@/components/signups/confirm-sheet";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { createHallLeagues, removeSheet, type HallLeaguesState } from "@/lib/hall-tools/hall-leagues";
import { hallDeps, useHall } from "@/lib/hall-tools/use-hall";

export function HallLeagues({ hallId }: { hallId: string }) {
  const { state, act } = useHall<HallLeaguesState, ReturnType<typeof createHallLeagues>>((emit) => createHallLeagues({ ...hallDeps(), hallId }, emit));
  if (state.kind === "loading" || state.kind === "hidden") return null;
  const asked = state.leagues.find((l) => l.id === state.asking) ?? null;
  const sheet = asked ? removeSheet(asked) : null;
  return (
    <Section title="Leagues listed at your hall" detail={HALL_LEAGUES_INTRO}>
      {state.leagues.length === 0 ? (
        <Card>
          <CardContent>
            <Text variant="muted">{state.kind === "failed" ? "Couldn't read the leagues just now. Pull down to try again." : HALL_LEAGUES_NONE}</Text>
          </CardContent>
        </Card>
      ) : (
        state.leagues.map((l) => (
          <View key={l.id} className="gap-2">
            <OpenRow title={l.name} detail={leagueTag(l)} onPress={() => router.push(`/leagues/${encodeURIComponent(l.id)}` as never)} />
            <Button
              size="sm"
              variant="outline"
              className="self-start"
              disabled={state.sending !== null}
              onPress={() => act.ask(l.id)}
              accessibilityLabel={`Remove ${l.name} from your hall`}
            >
              <Text>Remove</Text>
            </Button>
          </View>
        ))
      )}
      <Notice said={state.said} problem={!asked && state.problem ? { message: state.problem, field: null } : null} />
      <ConfirmSheet
        open={sheet !== null}
        title={sheet?.title ?? ""}
        body={sheet?.body ?? ""}
        confirm={sheet?.confirm ?? "Yes, remove it"}
        busyLabel={sheet?.busy}
        keep={sheet?.keep}
        busy={state.sending !== null}
        error={asked ? state.problem : null}
        onConfirm={() => void act.confirm()}
        onClose={() => act.cancel()}
      />
    </Section>
  );
}
