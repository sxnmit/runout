// The captain's card for Start next season (docs/decisions/0048-next-season.md): last season's
// team is on the list for a later season, and this phone's captain code opens it too. Opening it
// keeps the same code for the new team here (next-season.ts) and goes to its page.
import { router, type Href } from "expo-router";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { appLeagueDeps } from "./app-deps";
import type { TeamCode } from "./codes";
import { keepForNextSeason, type LaterTeam } from "./next-season";
import { Said } from "./parts";
import { STATUS_WORDS } from "./view";

export function NextSeasonTeamCard({ held, later }: { held: TeamCode; later: LaterTeam }) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  if (!held.captainCode) return null;
  return (
    <Card className="border-primary">
      <CardHeader>
        <CardTitle>{`You're back for ${later.seasonName}`}</CardTitle>
        <CardDescription>{`${later.teamName} is on the list for ${later.seasonName} (${STATUS_WORDS[later.seasonStatus]}). You run it with the same captain code. Make a new join link there for anyone new.`}</CardDescription>
      </CardHeader>
      {said ? (
        <CardContent>
          <Said text={said} tone="error" />
        </CardContent>
      ) : null}
      <CardFooter>
        <Button
          disabled={busy}
          aria-busy={busy}
          onPress={async () => {
            setBusy(true);
            const out = await keepForNextSeason(appLeagueDeps().codes, held, later);
            setBusy(false);
            if (!out.ok) return setSaid(out.message);
            router.push(out.path as Href);
          }}
        >
          <Text>{`Open ${later.seasonName}`}</Text>
        </Button>
      </CardFooter>
    </Card>
  );
}
