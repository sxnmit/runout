// PL5: the card that offers, once, to link this phone's saved sign-ups to the signed-in account.
// On Me it shows only the offer. On My sign-ups it also keeps a plain "Link to my account"
// button for sign-ups the person turned down before. Nothing is sent until Link is tapped.
import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import type { AccountState } from "@/lib/account";
import { useLinkSignups } from "@/lib/use-link-signups";

export type LinkOfferProps = {
  account: AccountState;
  /** Called after at least one sign-up was linked, to refresh the account. */
  onLinked?: () => void | Promise<void>;
  /** Show the by-hand button for sign-ups turned down earlier (My sign-ups). */
  manual?: boolean;
};

const count = (n: number) => (n === 1 ? "1 sign-up" : `${n} sign-ups`);

export function LinkOffer({ account, onLinked, manual = false }: LinkOfferProps) {
  const { signedIn, offer, busy, message, link, decline } = useLinkSignups(account, onLinked);
  if (!signedIn) return null;
  const ask = offer.ask.map((s) => s.eventId);
  const unlinked = offer.unlinked.map((s) => s.eventId);

  if (ask.length > 0) {
    return (
      <Card accessibilityLiveRegion="polite">
        <CardHeader>
          <CardTitle>Keep your sign-ups with your account?</CardTitle>
          <CardDescription>
            {`This phone has ${count(ask.length)} that ${ask.length === 1 ? "isn't" : "aren't"} on your account yet. Linking sends each sign-up's private code to Runout once, so the player shows under Player records on your account.`}
          </CardDescription>
          {message ? <Text variant="muted">{message}</Text> : null}
        </CardHeader>
        <CardFooter>
          <Button disabled={busy} onPress={() => void link(ask)}>
            <Text>{busy ? "Linking..." : "Link them"}</Text>
          </Button>
          <Button variant="outline" disabled={busy} onPress={() => void decline(ask)}>
            <Text>Not now</Text>
          </Button>
        </CardFooter>
      </Card>
    );
  }

  if (!manual && !message) return null;
  return (
    <View className="gap-2" accessibilityLiveRegion="polite">
      {message ? <Text variant="muted">{message}</Text> : null}
      {manual && unlinked.length > 0 ? (
        <Button variant="outline" disabled={busy} onPress={() => void link(unlinked)}>
          <Text>{busy ? "Linking..." : `Link ${count(unlinked.length)} to my account`}</Text>
        </Button>
      ) : null}
    </View>
  );
}
