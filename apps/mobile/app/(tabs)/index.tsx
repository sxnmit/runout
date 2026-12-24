import { Screen } from "@/components/screen";
import { CardBoundary, LeaguesCard, NearYouCard, NextUpCard, RecentCard, WelcomeCard } from "@/components/home/cards";
import { showWelcome } from "@/components/home/model";
import { useLocal } from "@/components/home/use-home";
import { Text } from "@/components/ui/text";
import { useSession } from "@/lib/use-session";

// The Home tab: what's next for this player and what's on near them. Every card hides itself
// when it has nothing, so Home works before leagues or news exist. Built in components/home.
export default function Home() {
  const local = useLocal();
  const session = useSession();
  const signedIn = session.status === "in";
  // The welcome waits for the phone's lists, so it never flashes for someone with history.
  const welcome = local.loaded && session.status !== "loading" && showWelcome({ signedIn, codes: local.codes.length, recent: local.recent.length });
  return (
    <Screen>
      <Text variant="h1">Runout</Text>
      {welcome ? <WelcomeCard /> : null}
      <CardBoundary title="Next up">
        <NextUpCard codes={local.codes} />
      </CardBoundary>
      <CardBoundary title="Recent events">
        <RecentCard recent={local.recent} onClear={local.clearRecent} />
      </CardBoundary>
      {local.loaded ? (
        <CardBoundary title="Near you">
          <NearYouCard city={local.city} onCity={local.setCity} />
        </CardBoundary>
      ) : null}
      <CardBoundary title="My leagues">
        <LeaguesCard signedIn={signedIn} />
      </CardBoundary>
    </Screen>
  );
}
