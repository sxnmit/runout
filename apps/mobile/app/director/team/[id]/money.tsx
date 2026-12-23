// DMS7 Money tab: the web team director's Money tab: what's collected and still owed, where you
// stand (teams with a spot, prizes, other costs, left over today), the break-even line, the prize
// and other-cost fields, who owes what (with each team's contact, for the director only) and the
// money held from teams that withdrew. Every figure comes from teamMoneyView (the domain's own
// money figures); fields commit through prizeChange and numberChange and the open event's apply. The
// app takes and sends no money.
// Contract: apps/mobile/tests/dms7-contract.md.
import type { TeamEvent } from "@runout/domain/teams";
import { View } from "react-native";
import { useOpenDirectorEvent } from "@/components/director/event-context";
import { ChangeField, type TeamApply } from "@/components/director/team/team-fields";
import { TEAM_NUMBER_FIELDS, numberChange, prizeChange, prizeLabel, teamMoneyView, type TeamMoneyLine } from "@/components/director/team/team-view";
import { Screen } from "@/components/screen";
import { Card, CardContent } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

export default function TeamMoneyTab() {
  const event = useOpenDirectorEvent<TeamEvent>();
  const e = event.saved?.t;
  if (!e) return null;
  const view = teamMoneyView(e);
  const apply: TeamApply = async (step) => {
    const done = await event.apply(step);
    return done.ok ? null : done.message;
  };
  const other = TEAM_NUMBER_FIELDS.otherCosts;

  return (
    <Screen className="pt-4">
      <Card>
        <CardContent className="gap-3 pt-4">
          {view.top.map((line) => (
            <Line key={line.label} line={line} big />
          ))}
        </CardContent>
      </Card>

      <View className="gap-2">
        <Text variant="label" className="text-muted-foreground">
          {view.standLabel}
        </Text>
        {view.lines.map((line) => (
          <Line key={line.label} line={line} />
        ))}
        <Text variant="muted">{view.breakEvenLine}</Text>
      </View>

      <View className="gap-3">
        <Text variant="label" className="text-muted-foreground">
          {view.costsLabel}
        </Text>
        {e.prizes.map((p, i) => (
          <ChangeField key={i} id={`prize-${i}`} label={prizeLabel(i)} value={String(p)} change={(text) => prizeChange(e, i, text)} apply={apply} keyboard="money" />
        ))}
        <ChangeField id="otherCosts" label={other.label} value={String(e.otherCosts)} change={(text) => numberChange(e, "otherCosts", text)} apply={apply} keyboard="money" />
      </View>

      {view.owing.length > 0 ? (
        <View className="gap-2">
          <Text variant="label" className="text-muted-foreground">
            {view.owingLabel}
          </Text>
          {view.owing.map((row) => (
            <View key={row.id} className="min-h-11 flex-row items-center justify-between gap-3 border-b border-border">
              <Text className="flex-1">
                <Text className="font-semibold">{row.name}</Text>
                {row.contact ? <Text variant="muted">{` · ${row.contact}`}</Text> : null}
              </Text>
              <Text className="font-semibold">{row.owes}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {view.heldLine ? <Text variant="muted">{view.heldLine}</Text> : null}
    </Screen>
  );
}

function Line({ line, big }: { line: TeamMoneyLine; big?: boolean }) {
  return (
    <View className="flex-row items-baseline justify-between gap-3">
      <Text className={cn("flex-1", big ? "text-body" : "text-small text-muted-foreground")}>{line.label}</Text>
      <Text className={cn("font-semibold", big ? "text-subhead" : "text-body", line.tone === "warn" && "text-status-caution", line.tone === "ok" && "text-status-ok")}>{line.amount}</Text>
    </View>
  );
}
