// /rankings/players/<id>: one player's rankings page (journeys R2 to R4). Rating, record,
// form, a chart of the rating and every rated match. The player themself, signed in, can
// leave or rejoin public leaderboards and appeal a match within 14 days, and sees each of
// their appeals as open, upheld or rejected with the hall's note (R6).
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { MyAppealsCard } from "@/components/rankings/appeal-parts";
import { appealsByMatch, myAppealsView } from "@/components/rankings/appeals";
import { loadMyAppeals, loadProfile, setPublic } from "@/components/rankings/calls";
import { FIND_MINE, gameLabel, gamesText, NOTHING_RATED_YET, pct, profileView, PROVISIONAL_NOTE, streakText } from "@/components/rankings/model";
import { BackButton, FargoNote, FormRow, MatchRow, PrivacyCard, ProvisionalTag, RatingChart, StatTile, StateCard } from "@/components/rankings/parts";
import { useCall } from "@/components/rankings/use-call";
import { api, type ApiCall } from "@/lib/api";
import { accountKey, untilSignInKnown } from "@/lib/sign-in-key";
import { useSession, useSignInKey } from "@/lib/use-session";

/** The clock, once a minute: an appeal button goes when its 14 days run out. */
function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

const NO_APPEALS: ApiCall<{ appeals: never[] }> = { ok: true, data: { appeals: [] }, status: 200 };

export default function PlayerScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const playerId = typeof id === "string" ? id : "";
  // Who is signed in: a hidden player's page (and their appeals) reads differently for its owner,
  // so both reads are keyed by the account too, and the next person on a shared phone never sees
  // the last one's answer.
  const who = useSignInKey();
  // After a privacy change the page reads itself again (retry), keeping the old copy up meanwhile.
  const { call, retry, busy } = useCall(accountKey(who, playerId), (signal) => (who === null ? untilSignInKnown() : loadProfile(api, playerId, signal)));
  const view = profileView(call);
  const now = useNow();
  const session = useSession();
  const [privacy, setPrivacy] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  // R6: the player's own appeals, read only once the page says it is theirs.
  const mine = view.kind === "ok" && view.profile.mine;
  const appeals = useCall(mine ? accountKey(who, `appeals|${playerId}`) : "not-mine", (signal) => (mine ? loadMyAppeals(api, signal) : Promise.resolve(NO_APPEALS)));
  const appealsNow = myAppealsView(appeals.call);
  const byMatch = appealsByMatch(appealsNow.kind === "list" ? appealsNow.appeals : null);

  if (view.kind !== "ok") {
    return (
      <Screen>
        <BackButton />
        <Text variant="h1">{view.kind === "loading" ? "Player" : view.title}</Text>
        {view.kind === "loading" ? (
          <StateCard title="Loading this player" />
        ) : view.kind === "missing" ? (
          <>
            <StateCard title={view.title} message={view.message} />
            {/* The same words for "no matches" and "hidden", so a stranger learns nothing; a signed-in
                person who may be the player is pointed to their own page, signed out to the sign-in. */}
            {session.status === "in" ? (
              <>
                <Text variant="small">{FIND_MINE}</Text>
                <Button variant="outline" className="self-start" onPress={() => router.push("/rankings/me")}>
                  <Text>Open My rankings</Text>
                </Button>
              </>
            ) : session.status === "out" ? (
              <Button variant="outline" className="self-start" onPress={() => router.push("/account")}>
                <Text>If this is you, sign in</Text>
              </Button>
            ) : null}
          </>
        ) : (
          <StateCard title={view.title} message={view.message} onRetry={view.retry ? retry : undefined} busy={busy} />
        )}
        <FargoNote />
      </Screen>
    );
  }

  const p = view.profile;
  const byGame = Object.entries(p.stats.byGameType);
  // Off public leaderboards, the owner is told first that only they can see the page.
  const hiddenOwn = p.mine && !p.public;
  const privacyCard = p.mine ? (
    <PrivacyCard
      isPublic={p.public}
      busy={privacy.busy || busy}
      error={privacy.error}
      onToggle={async () => {
        setPrivacy({ busy: true, error: null });
        const r = await setPublic(api, !p.public);
        setPrivacy({ busy: false, error: r.ok ? null : r.message });
        if (r.ok) retry();
      }}
    />
  ) : null;
  return (
    <Screen>
      <BackButton />
      <View className="gap-1">
        <Text variant="caption">Player</Text>
        <Text variant="h1">{p.player.name}</Text>
      </View>

      {hiddenOwn && privacyCard}

      <Card aria-label={`Runout rating ${p.rating}, ${gamesText(p.games)}${p.provisional ? ", provisional" : ""}`}>
        <CardHeader>
          <Text variant="caption">Runout rating</Text>
          <Text variant="display">{p.rating}</Text>
          <View className="flex-row items-center gap-2">
            <Text variant="muted">{gamesText(p.games)}</Text>
            {p.provisional && <ProvisionalTag />}
          </View>
          {p.provisional && <CardDescription>{PROVISIONAL_NOTE}</CardDescription>}
        </CardHeader>
      </Card>

      {!hiddenOwn && privacyCard}

      {p.mine && <MyAppealsCard view={appealsNow} onRetry={appeals.retry} busy={appeals.busy} />}

      <View className="flex-row flex-wrap gap-2" aria-label="Record">
        <StatTile label="Played" value={p.stats.played} />
        <StatTile label="Won - lost" value={`${p.stats.won} - ${p.stats.lost}`} />
        <StatTile label="Win rate" value={pct(p.stats.winRate)} />
        <StatTile label="Best rating" value={p.stats.bestRating} />
        <StatTile label="Streak" value={streakText(p.stats.streak)} />
      </View>

      {p.stats.recent.length > 0 && (
        <View className="gap-2">
          <Text variant="h2">Last {p.stats.recent.length}, newest first</Text>
          <FormRow recent={p.stats.recent} />
        </View>
      )}

      {byGame.length > 1 && (
        <Card>
          <CardHeader>
            <CardTitle>By game</CardTitle>
          </CardHeader>
          <CardContent className="gap-1">
            {byGame.map(([g, s]) => (
              <Text key={g} variant="small">
                {gameLabel(g)}: {s.won} won, {s.lost} lost
              </Text>
            ))}
          </CardContent>
        </Card>
      )}

      {p.history.length > 1 && <RatingChart history={p.history} />}

      <View className="gap-2">
        <Text variant="h2">Rated matches</Text>
        {p.history.length === 0 ? (
          <StateCard title="No rated matches yet" message={p.mine ? NOTHING_RATED_YET : "Matches show up here once a hall sends in an event's results."} />
        ) : (
          <Card className="gap-0 py-0" role="list" aria-label="Rated matches, newest first">
            {p.history.map((h, i) => (
              <MatchRow key={h.matchId} h={h} mine={p.mine} now={now} last={i === p.history.length - 1} appeal={byMatch.get(h.matchId)} onAppealed={appeals.retry} />
            ))}
          </Card>
        )}
      </View>
      <FargoNote />
    </Screen>
  );
}
