import { View } from "react-native";
import { Wordmark } from "@/components/brand/wordmark";
import { Overline } from "@/components/pool/bits";
import { Screen } from "@/components/screen";
import { CardBoundary, LeaguesCard, NearYouCard, NextUpCard, RecentCard, WelcomeCard } from "@/components/home/cards";
import { showWelcome } from "@/components/home/model";
import { useLocal } from "@/components/home/use-home";
import { useSession } from "@/lib/use-session";

// The Home tab: what's next for this player and what's on near them. Every card hides itself
// when it has nothing, so Home works before leagues or news exist. Built in components/home.
// v1 look: the wordmark heads the screen with today's date, sports-app style.
export default function Home() {
  const local = useLocal();
  const session = useSession();
  const signedIn = session.status === "in";
  // The welcome waits for the phone's lists, so it never flashes for someone with history.
  const welcome = local.loaded && session.status !== "loading" && showWelcome({ signedIn, codes: local.codes.length, recent: local.recent.length });
  // The day, as sports apps head their scores: "Thu, Dec 24" in the phone's own language.
  const today = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" }).format(new Date());
  return (
    <Screen>
      <View className="flex-row items-end justify-between gap-3 pt-2">
        <Wordmark heading height={30} />
        <Overline>{today}</Overline>
      </View>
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
