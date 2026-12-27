// /venues/manage/<venueId>: a venue account's staff. Anyone on the staff sees who is on it; an
// owner also invites by email (the server makes a link, shown once, that the owner shares
// themselves: nothing is emailed or texted), cancels open invites, changes roles and removes
// people (or leaves), each removal behind a confirm sheet. Below: the venue's memberships, and
// for owners and managers its rankings desk; for owners, deleting a venue account that keeps
// nothing (decision 0053), and for an only owner a line on what leaving needs first. Steps
// and rules: lib/hall-tools/staff.ts.
import { router, useLocalSearchParams } from "expo-router";
import { HeaderShownContext } from "expo-router/react-navigation";
import { use, useEffect, useState } from "react";
import { Platform, RefreshControl, ScrollView, Share, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ROLE_HELP, ROLE_LABELS, VENUE_ROLES, lastOwnerRefusal, type VenueRole } from "@runout/domain/venue-access";
import { ONLY_OWNER, VENUE_DELETE_WORDS, isVenueDeleteConfirmation } from "@runout/domain/venue-close";
import { Field } from "@/components/account/parts";
import { Badge } from "@/components/finder/badge";
import { Choices, NotReady, Notice, OpenRow, Section, Stale } from "@/components/hall-tools/parts";
import { ConfirmSheet } from "@/components/signups/confirm-sheet";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { screenTopPadding } from "@/lib/back";
import { copyText } from "@/lib/copy-text";
import { HALL_ROUTES } from "@/lib/hall-tools/common";
import { createStaff, inviteLine, ownersIn, removeWords, staffCan, whoOf, youAre, type StaffState } from "@/lib/hall-tools/staff";
import { hallDeps, useHall } from "@/lib/hall-tools/use-hall";
import { WEB_ORIGIN } from "@/lib/links";

const roleWords = (r: VenueRole) => ROLE_LABELS[r];

export default function VenueStaffScreen() {
  const { venueId } = useLocalSearchParams<{ venueId: string }>();
  const id = String(venueId ?? "");
  const insets = useSafeAreaInsets();
  const headerShown = use(HeaderShownContext);
  const { state, act } = useHall<StaffState, ReturnType<typeof createStaff>>((emit) => createStaff({ ...hallDeps(), venueId: id, origin: WEB_ORIGIN }, emit));
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<VenueRole>("staff");
  const [typedName, setTypedName] = useState("");
  const { load, busy, said, problem, shown, ask, left } = state;

  useEffect(() => {
    if (left) router.replace(HALL_ROUTES.hub as never);
  }, [left]);

  // The invite boxes are this screen's own: when the list goes (an account change, a refusal,
  // a sign-out), what was typed goes with it, so the next owner on this phone starts empty.
  // Adjusted while drawing, against the last draw's value (React's pattern for this, no effect).
  const listed = load.kind === "ready";
  const [wasListed, setWasListed] = useState(listed);
  if (listed !== wasListed) {
    setWasListed(listed);
    if (!listed) {
      setEmail("");
      setRole("staff");
      setTypedName("");
    }
  }

  if (load.kind !== "ready") {
    return (
      <View className="flex-1 bg-background">
        <ScrollView className="flex-1" contentContainerClassName="gap-6 px-4 pb-8" contentContainerStyle={{ paddingTop: screenTopPadding(headerShown, insets.top) }}>
          <Text variant="h1">Staff</Text>
          <NotReady load={load} what="this venue's staff" onRetry={() => void act.load()} />
        </ScrollView>
      </View>
    );
  }

  const { name, list } = load.data;
  const can = staffCan(list.role);
  const owners = ownersIn(list);
  const asked = ask ? list.staff.find((m) => m.userId === ask.userId) ?? null : null;
  const words = asked ? removeWords(asked, name) : null;
  const mayDesk = list.role === "owner" || list.role === "manager";

  const shareLink = async () => {
    if (!shown) return;
    if (Platform.OS === "web") {
      const done = await copyText(shown.link);
      act.note(done === "copied" ? "Link copied. Send it to them yourself, by text or email." : "Select the link and copy it.");
      return;
    }
    try {
      await Share.share({ message: shown.link });
    } catch {
      act.note("Couldn't open the share sheet. Press and hold the link to copy it.");
    }
  };

  return (
    <View className="flex-1 bg-background">
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-6 px-4 pb-8"
        contentContainerStyle={{ paddingTop: screenTopPadding(headerShown, insets.top) }}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={state.refreshing} onRefresh={() => void act.load(true)} />}
      >
        <View className="gap-1">
          <Text variant="caption">Venue staff</Text>
          <Text variant="h1">{name}</Text>
          <Text variant="muted">{youAre(list.role)}</Text>
          {list.role === "owner" && owners === 1 ? <Text variant="muted">{ONLY_OWNER}</Text> : null}
        </View>
        <Stale text={load.stale} />
        <Notice said={said} problem={problem?.field === "email" || problem?.field === "confirm" ? null : problem} />

        <Section title="Staff" detail={can.changeRole ? VENUE_ROLES.map((r) => `${roleWords(r)}: ${ROLE_HELP[r]}.`).join(" ") : undefined}>
          {list.staff.map((m) => {
            const who = whoOf(m);
            const lastOwner = lastOwnerRefusal(m.role, null, owners) !== null;
            return (
              <Card key={m.userId}>
                <CardHeader>
                  <View className="flex-row items-center gap-3">
                    <View className="flex-1 gap-0.5">
                      <CardTitle numberOfLines={2}>
                        {who}
                        {m.you ? " (you)" : ""}
                      </CardTitle>
                      {m.email && m.displayName ? (
                        <Text variant="muted" numberOfLines={1} selectable>
                          {m.email}
                        </Text>
                      ) : null}
                    </View>
                    {!can.changeRole ? (
                      <Badge variant={m.role === "owner" ? "default" : "outline"}>
                        <Text>{roleWords(m.role)}</Text>
                      </Badge>
                    ) : null}
                  </View>
                </CardHeader>
                {can.changeRole ? (
                  <CardContent className="gap-3">
                    <Choices
                      label={`Role for ${who}`}
                      options={VENUE_ROLES}
                      value={m.role}
                      disabled={busy}
                      wordsOf={roleWords}
                      onChange={(to) => void act.setRole(m.userId, to)}
                    />
                  </CardContent>
                ) : null}
                {can.remove ? (
                  <CardFooter>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy || lastOwner}
                      onPress={() => act.askRemove(m.userId)}
                      accessibilityLabel={m.you ? `Leave ${name}` : `Remove ${who}`}
                      accessibilityHint={lastOwner ? "A venue needs at least one owner." : undefined}
                    >
                      <Text>{m.you ? "Leave venue" : "Remove"}</Text>
                    </Button>
                    {lastOwner ? <Text variant="caption">A venue needs at least one owner.</Text> : null}
                  </CardFooter>
                ) : null}
              </Card>
            );
          })}
        </Section>

        {can.invite ? (
          <Section title="Invite someone" detail="They need a Runout account with this email to join. Nothing is emailed: you get a link to send them yourself.">
            <Card>
              <CardContent className="gap-4">
                <Field
                  label="Their email"
                  value={email}
                  onChangeText={setEmail}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="off"
                  problem={problem?.field === "email" ? problem.message : null}
                />
                <Choices label="Role" options={VENUE_ROLES} value={role} onChange={setRole} wordsOf={roleWords} disabled={busy} />
                <Button
                  className="self-start"
                  disabled={busy || !email.trim()}
                  onPress={async () => {
                    if (await act.invite(email, role)) setEmail("");
                  }}
                >
                  <Text>{busy ? "Making the link" : "Make invite link"}</Text>
                </Button>
              </CardContent>
            </Card>
            {shown ? (
              <Card className="border-status-ok" role="group" aria-label="Invite link">
                <CardHeader>
                  <CardTitle>Link for {shown.email ?? "anyone"}</CardTitle>
                  <CardDescription>It works once, until {shown.until}. You won&apos;t see it again: if it&apos;s lost, cancel the invite and make a new one.</CardDescription>
                </CardHeader>
                <CardContent className="gap-3">
                  <Text selectable className="rounded-control bg-secondary px-3 py-3 text-small" accessibilityLabel="Invite link">
                    {shown.link}
                  </Text>
                  <View className="flex-row flex-wrap gap-2">
                    <Button size="sm" onPress={() => void shareLink()}>
                      <Text>{Platform.OS === "web" ? "Copy link" : "Share link"}</Text>
                    </Button>
                    <Button size="sm" variant="ghost" onPress={() => act.hideLink()}>
                      <Text>Done</Text>
                    </Button>
                  </View>
                </CardContent>
              </Card>
            ) : null}
          </Section>
        ) : null}

        {can.seeInvites && list.invites.length > 0 ? (
          <Section title="Open invites">
            {list.invites.map((i) => (
              <Card key={i.inviteId}>
                <CardContent className="flex-row items-center gap-3">
                  <Text className="flex-1" numberOfLines={2}>
                    {inviteLine(i)}
                  </Text>
                  <Button size="sm" variant="outline" disabled={busy} onPress={() => void act.cancelInvite(i.inviteId)} accessibilityLabel={`${i.expired ? "Clear" : "Cancel"} the invite for ${i.email ?? "anyone"}`}>
                    <Text>{i.expired ? "Clear" : "Cancel"}</Text>
                  </Button>
                </CardContent>
              </Card>
            ))}
          </Section>
        ) : null}

        <Section title="More for this venue">
          <OpenRow title="Memberships" detail={mayDesk ? "Plans and members" : "Members and plans"} onPress={() => router.push(HALL_ROUTES.memberships(id) as never)} />
          {mayDesk ? <OpenRow title="Rankings desk" detail="Appeals on results played here" onPress={() => router.push(`/rankings/desk?venueId=${encodeURIComponent(id)}` as never)} /> : null}
          <OpenRow title="Leaderboard" detail="Rankings for this venue" onPress={() => router.push(`/rankings?venueId=${encodeURIComponent(id)}` as never)} />
        </Section>

        {list.role === "owner" ? (
          <Section title={VENUE_DELETE_WORDS.heading} detail={VENUE_DELETE_WORDS.body}>
            <Card>
              <CardContent className="gap-4">
                <Field
                  label={VENUE_DELETE_WORDS.confirm(name)}
                  value={typedName}
                  onChangeText={setTypedName}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="off"
                  problem={problem?.field === "confirm" ? problem.message : null}
                />
                <Button className="self-start" variant="destructive" disabled={busy || !isVenueDeleteConfirmation(typedName, name)} onPress={() => void act.deleteVenue(typedName)}>
                  <Text>{busy ? "Deleting" : VENUE_DELETE_WORDS.button}</Text>
                </Button>
              </CardContent>
            </Card>
          </Section>
        ) : null}
      </ScrollView>
      <ConfirmSheet
        open={ask !== null && words !== null}
        title={words?.title ?? ""}
        body={words?.body ?? ""}
        confirm={words?.confirm ?? "Remove"}
        busyLabel={words?.busy}
        keep={words?.keep}
        busy={busy}
        error={ask ? (problem?.message ?? null) : null}
        onConfirm={() => void act.confirm()}
        onClose={() => act.close()}
      />
    </View>
  );
}
