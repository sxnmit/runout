// /venues/manage/<venueId>/memberships: a venue account's plans and members. Owners and managers
// add, edit, close and reopen plans and cancel a member (behind a confirm sheet that says when
// it ends); plain staff see the same lists without the buttons. Someone not on the staff sees
// only that they aren't, and nothing of the venue is read for them. No payment step: joining a
// plan and paying stay where they are (Stripe test only). Steps and rules: lib/hall-tools/plans.ts.
import { useLocalSearchParams } from "expo-router";
import { HeaderShownContext } from "expo-router/react-navigation";
import { use, useState } from "react";
import { RefreshControl, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { draftOf, EMPTY_PLAN, priceText } from "@runout/api/plan-form";
import { cleanSearch, counterWord, MAX_SEARCH, searchLine, searchMembers } from "@runout/domain/member-check";
import { Field } from "@/components/account/parts";
import { Badge } from "@/components/finder/badge";
import { Choices, NotReady, Notice, Section, Stale } from "@/components/hall-tools/parts";
import { PlanForm } from "@/components/hall-tools/plan-form";
import { ConfirmSheet } from "@/components/signups/confirm-sheet";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { screenTopPadding } from "@/lib/back";
import { cancellable, cancelsNowRow, cancelWords, createPlans, FILTERS, filterLabel, managesPlans, memberLine, PLAN_FIELDS, type PlansState } from "@/lib/hall-tools/plans";
import { hallDeps, useHall } from "@/lib/hall-tools/use-hall";

export default function VenueMembershipsScreen() {
  const { venueId } = useLocalSearchParams<{ venueId: string }>();
  const id = String(venueId ?? "");
  const insets = useSafeAreaInsets();
  const headerShown = use(HeaderShownContext);
  const { state, act } = useHall<PlansState, ReturnType<typeof createPlans>>((emit) => createPlans({ ...hallDeps(), venueId: id }, emit));
  const { load, busy, said, problem, ask, editing, filter, now } = state;
  // The counter's name search: over the rows already loaded, so it shows staff nothing new.
  const [search, setSearch] = useState("");
  const top = { paddingTop: screenTopPadding(headerShown, insets.top) };

  if (load.kind !== "ready") {
    return (
      <View className="flex-1 bg-background">
        <ScrollView className="flex-1" contentContainerClassName="gap-6 px-4 pb-8" contentContainerStyle={top}>
          <Text variant="h1">Memberships</Text>
          <NotReady load={load} what="this venue's memberships" onRetry={() => void act.load()} />
        </ScrollView>
      </View>
    );
  }

  const { name, role, plans, members } = load.data;
  const shown = searchMembers(members, search);
  const found = searchLine(shown.length, members.length, search);
  const manage = managesPlans(role);
  const asked = ask ? members.find((m) => m.membershipId === ask.membershipId) ?? null : null;
  const words = asked ? cancelWords(asked, name, now) : null;
  // A plan form's own problem shows under its box; anything else above the lists.
  const formOpen = manage && problem !== null && PLAN_FIELDS.includes(problem.field ?? "");

  return (
    <View className="flex-1 bg-background">
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-6 px-4 pb-8"
        contentContainerStyle={top}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={state.refreshing} onRefresh={() => void act.load(true)} />}
      >
        <View className="gap-1">
          <Text variant="caption">{name}</Text>
          <Text variant="h1">Memberships</Text>
        </View>
        <Stale text={load.stale} />
        <Notice said={said} problem={ask || formOpen ? null : problem} />

        <Section title="Members" detail="Names only. Members' emails and phones never show here.">
          <Field
            label="Find a member"
            value={search}
            onChangeText={(t) => setSearch(cleanSearch(t))}
            placeholder="Type a name"
            hint="Check a member at the counter: their member pass shows the same plan and status as this list."
            autoCorrect={false}
            autoComplete="off"
            maxLength={MAX_SEARCH}
            returnKeyType="search"
          />
          <Choices label="Show" options={FILTERS} value={filter} wordsOf={filterLabel} onChange={(f) => void act.setFilter(f)} />
          {found ? (
            <Text variant="small" aria-live="polite">
              {found}
            </Text>
          ) : null}
          {members.length === 0 ? <Text variant="muted">No members to show.</Text> : null}
          {shown.map((m) => (
            <Card key={m.membershipId}>
              <CardHeader>
                <View className="flex-row items-center gap-3">
                  <View className="flex-1 gap-0.5">
                    <CardTitle numberOfLines={2}>{m.name ?? "A player"}</CardTitle>
                    <Text variant="muted">{m.planName}</Text>
                  </View>
                  {/* The same word the member's pass shows, by the same rule (member prices apply now). */}
                  <Badge variant={counterWord(m, now).member ? "ok" : "outline"}>
                    <Text>{counterWord(m, now).word}</Text>
                  </Badge>
                </View>
              </CardHeader>
              <CardContent>
                <Text variant="small">{memberLine(m)}</Text>
              </CardContent>
              {manage && cancellable(m) ? (
                <CardFooter>
                  <Button size="sm" variant="outline" disabled={busy} onPress={() => act.askCancel(m.membershipId)} accessibilityLabel={`${cancelsNowRow(m, now) ? "End" : "Cancel"} ${m.name ?? "this member"}'s membership`}>
                    <Text>{cancelsNowRow(m, now) ? "End now" : "Cancel at period end"}</Text>
                  </Button>
                </CardFooter>
              ) : null}
            </Card>
          ))}
        </Section>

        <Section title="Plans" detail={manage ? "Add, edit and close plans. A price change applies to new members only." : "Owners and managers change plans."}>
          {plans.length === 0 ? <Text variant="muted">No plans yet.</Text> : null}
          {plans.map((p) =>
            editing === p.id ? (
              <Card key={p.id}>
                <CardHeader>
                  <CardTitle>Edit {p.name}</CardTitle>
                </CardHeader>
                <CardContent>
                  <PlanForm start={draftOf(p)} editing busy={busy} problem={problem} onSave={(d) => act.savePlan(d, p.id)} onCancel={() => act.edit(null)} />
                </CardContent>
              </Card>
            ) : (
              <Card key={p.id} className={p.active ? undefined : "opacity-80"}>
                <CardHeader>
                  <View className="flex-row items-center gap-3">
                    <View className="flex-1 gap-0.5">
                      <CardTitle numberOfLines={2}>{p.name}</CardTitle>
                      <Text className="font-semibold text-subhead">{priceText(p.priceCents, p.currency, p.interval)}</Text>
                      {p.eventDiscountPct > 0 ? <Text variant="muted">{p.eventDiscountPct}% off event entries</Text> : null}
                    </View>
                    <Badge variant={p.active ? "ok" : "outline"}>
                      <Text>{p.active ? "Open" : "Closed to new members"}</Text>
                    </Badge>
                  </View>
                </CardHeader>
                {manage ? (
                  <CardFooter className="flex-wrap">
                    <Button size="sm" variant="outline" disabled={busy} onPress={() => act.edit(p.id)} accessibilityLabel={`Edit ${p.name}`}>
                      <Text>Edit</Text>
                    </Button>
                    {p.active ? (
                      <Button size="sm" variant="ghost" disabled={busy} onPress={() => void act.closePlan(p.id)} accessibilityLabel={`Close ${p.name} to new members`}>
                        <Text>Close to new members</Text>
                      </Button>
                    ) : (
                      <Button size="sm" variant="ghost" disabled={busy} onPress={() => void act.reopenPlan(p.id)} accessibilityLabel={`Reopen ${p.name}`}>
                        <Text>Reopen</Text>
                      </Button>
                    )}
                  </CardFooter>
                ) : null}
              </Card>
            ),
          )}
          {manage && editing === null ? (
            <Card>
              <CardHeader>
                <CardTitle>Add a plan</CardTitle>
              </CardHeader>
              <CardContent>
                <PlanForm start={EMPTY_PLAN} editing={false} busy={busy} problem={problem} onSave={(d) => act.savePlan(d, null)} />
              </CardContent>
            </Card>
          ) : null}
        </Section>

      </ScrollView>
      <ConfirmSheet
        open={ask !== null && words !== null}
        title={words?.title ?? ""}
        body={words?.body ?? ""}
        confirm={words?.confirm ?? "Cancel membership"}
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
