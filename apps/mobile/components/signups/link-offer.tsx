// PL5: the card that offers, once, to link this phone's saved sign-ups to the signed-in account.
// Each sign-up is named (player and event) with its own tick, since a phone can be shared and
// only the person's own should go. On Me it shows only the offer. On My sign-ups it also keeps
// a by-hand list for sign-ups turned down before. Nothing is sent until Link is tapped.
import { useMemo, useState } from "react";
import { View } from "react-native";
import { CheckRow } from "@/components/account/parts";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import type { AccountState } from "@/lib/account";
import type { OfferItem } from "@/lib/link-signups";
import { dateWords } from "@/lib/my-signups";
import { useLinkSignups } from "@/lib/use-link-signups";

export type LinkOfferProps = {
  account: AccountState;
  /** Called after at least one sign-up was linked, to refresh the account. */
  onLinked?: () => void | Promise<void>;
  /** Show the by-hand list for sign-ups turned down earlier (My sign-ups). */
  manual?: boolean;
};

const count = (n: number) => (n === 1 ? "1 sign-up" : `${n} sign-ups`);

function eventLine(item: OfferItem): string {
  const when = dateWords(item.eventDate);
  if (!item.eventName) return "An event saved on this phone";
  return when ? `${item.eventName}, ${when}` : item.eventName;
}

/** Ticks for a list: `start` picks which begin ticked; the state keeps only what the person flipped. */
function useTicks(items: OfferItem[], start: (item: OfferItem) => boolean) {
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(() => new Set());
  const ticked = new Set(items.filter((i) => start(i) !== flipped.has(i.eventId)).map((i) => i.eventId));
  const toggle = (id: string, on: boolean) => {
    const item = items.find((i) => i.eventId === id);
    if (!item) return;
    setFlipped((f) => {
      const next = new Set(f);
      if (on === start(item)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const chosen = items.filter((i) => ticked.has(i.eventId)).map((i) => i.eventId);
  const passed = items.filter((i) => !ticked.has(i.eventId)).map((i) => i.eventId);
  return { ticked, toggle, chosen, passed };
}

function Choices({ items, ticked, toggle }: { items: OfferItem[]; ticked: Set<string>; toggle: (id: string, on: boolean) => void }) {
  return (
    <View className="gap-1">
      {items.map((item) => (
        <CheckRow key={item.eventId} checked={ticked.has(item.eventId)} onChange={(on) => toggle(item.eventId, on)}>
          <Text>{item.name || "No name"}</Text>
          <Text variant="muted">{eventLine(item)}</Text>
        </CheckRow>
      ))}
    </View>
  );
}

export function LinkOffer({ account, onLinked, manual = false }: LinkOfferProps) {
  const { signedIn, offer, busy, message, link, decline } = useLinkSignups(account, onLinked);
  // New offers start ticked (each one is named); by hand, only ones this account turned down itself.
  const asking = useTicks(offer.ask, () => true);
  const byHand = useMemo(() => offer.unlinked.filter((i) => !offer.ask.some((a) => a.eventId === i.eventId)), [offer]);
  const later = useTicks(byHand, (i) => i.mine);
  if (!signedIn) return null;

  if (offer.ask.length > 0) {
    return (
      <Card accessibilityLiveRegion="polite">
        <CardHeader>
          <CardTitle>Keep your sign-ups with your account?</CardTitle>
          <CardDescription>
            {`This phone has ${count(offer.ask.length)} that ${offer.ask.length === 1 ? "isn't" : "aren't"} on any account yet. Tick only your own. Linking sends each ticked sign-up's private code to Runout once, so the player shows under Player records on your account.`}
          </CardDescription>
          {message ? <Text variant="muted">{message}</Text> : null}
        </CardHeader>
        <CardContent>
          <Choices items={offer.ask} ticked={asking.ticked} toggle={asking.toggle} />
        </CardContent>
        <CardFooter>
          <Button disabled={busy || asking.chosen.length === 0} onPress={() => void link(asking.chosen, asking.passed)}>
            <Text>{busy ? "Linking..." : `Link ${count(asking.chosen.length)}`}</Text>
          </Button>
          <Button variant="outline" disabled={busy} onPress={() => void decline(offer.ask.map((s) => s.eventId))}>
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
      {manual && byHand.length > 0 ? (
        <>
          <Choices items={byHand} ticked={later.ticked} toggle={later.toggle} />
          <Button variant="outline" disabled={busy || later.chosen.length === 0} onPress={() => void link(later.chosen)}>
            <Text>{busy ? "Linking..." : `Link ${count(later.chosen.length)} to my account`}</Text>
          </Button>
        </>
      ) : null}
    </View>
  );
}
