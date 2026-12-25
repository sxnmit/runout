// The card on a finished or past event's screen (lives: This event; team: Settings) that opens
// "Run this again" (app/director/again/[id].tsx, docs/decisions/0045-run-this-again.md).
import { canRunAgain, type AgainEvent } from "@runout/domain/director/run-again";
import { router } from "expo-router";
import { todayDate } from "@/components/director/create/create-event";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { againPath } from "@/lib/director/run-again";

export function RunAgainCard({ event }: { event: AgainEvent }) {
  if (!canRunAgain(event, todayDate())) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Same time next week?</CardTitle>
        <CardDescription>Make a new event with these settings on a day you pick. You check it before it goes up. Players, results and money stay with this one.</CardDescription>
      </CardHeader>
      <CardContent>
        <Button variant="outline" onPress={() => router.push(againPath(event.id))}>
          <Text>Run this again</Text>
        </Button>
      </CardContent>
    </Card>
  );
}
