// /rankings/desk: the hall's appeals desk (journey R5), for a venue's owner or a manager,
// signed in. Lists the hall's open appeals, oldest first, each with the match and the player's
// reason; the director upholds one (correcting the result) or rejects it, with a note and a
// confirm step. Below that, "Correct a result" corrects or voids any of a player's matches
// played at the hall, found from their rankings link, as the web desk does. With more than one
// hall, ?venueId= picks which one.
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { DeskAppealCard } from "@/components/rankings/appeal-parts";
import { CorrectCard } from "@/components/rankings/correct-parts";
import { deskAppealsView, deskView, DESK_WORDS, pickVenue } from "@/components/rankings/appeals";
import { loadMyVenues, loadVenueAppeals } from "@/components/rankings/calls";
import { BackButton, Chip, StateCard } from "@/components/rankings/parts";
import { useCall } from "@/components/rankings/use-call";
import { api } from "@/lib/api";
import { accountKey, untilSignInKnown } from "@/lib/sign-in-key";
import { useSignInKey } from "@/lib/use-session";

export default function AppealsDeskScreen() {
  const params = useLocalSearchParams<{ venueId?: string }>();
  // Each read is keyed by who is signed in: the next person on a shared phone never sees the last one's halls or appeals.
  const who = useSignInKey();
  const venues = useCall(accountKey(who, "venues"), (signal) => (who === null ? untilSignInKnown() : loadMyVenues(api, signal)));
  const view = deskView(venues.call);

  return (
    <Screen>
      <BackButton label="Back" />
      <View className="gap-1">
        <Text variant="caption">Hall rankings</Text>
        <Text variant="h1">{DESK_WORDS.title}</Text>
        <Text variant="muted">{DESK_WORDS.intro}</Text>
      </View>
      {view.kind === "loading" ? (
        <StateCard title="Finding your halls" />
      ) : view.kind === "signed-out" ? (
        <>
          <StateCard title="Sign in to answer appeals" message={DESK_WORDS.signedOut} />
          <Button className="self-start" onPress={() => router.push("/account")}>
            <Text>Sign in</Text>
          </Button>
        </>
      ) : view.kind === "not-director" ? (
        <StateCard title="No halls to manage" message={DESK_WORDS.notDirector} />
      ) : view.kind === "error" ? (
        <StateCard title={view.title} message={view.message} onRetry={view.retry ? venues.retry : undefined} busy={venues.busy} />
      ) : (
        <HallAppeals venues={view.venues} wanted={typeof params.venueId === "string" ? params.venueId : null} />
      )}
    </Screen>
  );
}

function HallAppeals({ venues, wanted }: { venues: { venueId: string; name: string }[]; wanted: string | null }) {
  const venue = pickVenue(venues, wanted)!;
  const who = useSignInKey();
  const { call, retry, busy } = useCall(accountKey(who, venue.venueId), (signal) => (who === null ? untilSignInKnown() : loadVenueAppeals(api, venue.venueId, signal)));
  const view = deskAppealsView(call);
  const [done, setDone] = useState<string | null>(null);

  return (
    <View className="gap-4">
      {venues.length > 1 && (
        <View className="gap-2">
          <Text variant="label" nativeID="hall-pick">
            Hall
          </Text>
          <View className="flex-row flex-wrap gap-2" role="radiogroup" aria-labelledby="hall-pick">
            {venues.map((v) => (
              <Chip
                key={v.venueId}
                label={v.name}
                selected={v.venueId === venue.venueId}
                onPress={() => {
                  setDone(null);
                  router.setParams({ venueId: v.venueId });
                }}
              />
            ))}
          </View>
        </View>
      )}
      <Text variant="h2">Open appeals at {venue.name}</Text>
      {done && (
        <Text variant="small" role="status" aria-live="polite" className="text-status-ok">
          {done}
        </Text>
      )}
      {view.kind === "loading" ? (
        <StateCard title="Loading open appeals" />
      ) : view.kind === "error" ? (
        <StateCard title="Couldn't load the appeals" message={view.message} onRetry={view.retry ? retry : undefined} busy={busy} />
      ) : view.kind === "empty" ? (
        <StateCard title="All caught up" message={DESK_WORDS.noAppeals} />
      ) : (
        view.appeals.map((a) => (
          <DeskAppealCard
            key={a.id}
            a={a}
            onDecided={(words) => {
              setDone(words);
              retry();
            }}
            onStale={retry}
          />
        ))
      )}
      {/* Keyed on the hall, so a match looked up for one hall never shows under another. */}
      <CorrectCard key={venue.venueId} />
      <Button variant="link" size="sm" className="self-start px-0" onPress={() => router.push(`/rankings?venueId=${encodeURIComponent(venue.venueId)}`)}>
        <Text>See {venue.name}&apos;s leaderboard</Text>
      </Button>
    </View>
  );
}
