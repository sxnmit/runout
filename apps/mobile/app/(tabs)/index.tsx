import { useState } from "react";
import { View } from "react-native";
import { Wordmark } from "@/components/brand/wordmark";
import { Overline } from "@/components/pool/bits";
import { Screen } from "@/components/screen";
import { CardBoundary, LeaguesCard, NearYouCard, NextUpCard, RankingsCard, RecentCard } from "@/components/home/cards";
import { useLocal } from "@/components/home/use-home";
import { useSession } from "@/lib/use-session";

// The Home tab: what's happening first, as sports apps open on live scores. A hero on felt leads:
// the player's next sign-up when the phone holds one, otherwise the soonest event near them (their
// city, the last one searched, or Toronto). Then what's on nearby, the rankings, halls, recent
// events and leagues. Every card hides itself when it has nothing. The welcome is the first-launch
// sheet only (components/links/welcome.tsx), never a card here. Built in components/home.
export default function Home() {
  const local = useLocal();
  const session = useSession();
  const signedIn = session.status === "in";
  // Whether Next up is leading Home (loading or showing a sign-up); Near you leads when it isn't.
  const [nextUpLeads, setNextUpLeads] = useState<boolean | null>(null);
  const nearYouLeads = local.loaded && (local.codes.length === 0 || nextUpLeads === false);
  // The day, as sports apps head their scores: "Thu, Dec 24" in the phone's own language.
  const today = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" }).format(new Date());
  return (
    <Screen>
      <View className="flex-row items-end justify-between gap-3 pt-2">
        <Wordmark heading height={30} />
        <Overline>{today}</Overline>
      </View>
      <CardBoundary title="Next up">
        <NextUpCard codes={local.codes} onShows={setNextUpLeads} />
      </CardBoundary>
      {local.loaded ? (
        <CardBoundary title="Near you">
          <NearYouCard city={local.city} onCity={local.setCity} hero={nearYouLeads} />
        </CardBoundary>
      ) : null}
      <CardBoundary title="Rankings">
        <RankingsCard />
      </CardBoundary>
      <CardBoundary title="Recent events">
        <RecentCard recent={local.recent} onClear={local.clearRecent} />
      </CardBoundary>
      <CardBoundary title="My leagues">
        <LeaguesCard signedIn={signedIn} />
      </CardBoundary>
    </Screen>
  );
}
