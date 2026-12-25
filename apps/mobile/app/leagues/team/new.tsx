// /leagues/team/new?leagueId=<league>&seasonId=<season>: register a new team in a league season
// that is taking teams, with yourself as its captain. Without ids it asks for the league's link
// (the web league page, or the app's season page). The server answers the team's captain code
// and join link once: this phone keeps them in the secure store (codes.ts) and shows them here
// to copy. Same rules and words as the web (apps/events/app/leagues/new-team.tsx).
import { router, useLocalSearchParams, type Href } from "expo-router";
import { useState } from "react";
import { Platform, Share, View } from "react-native";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { copyText } from "@/lib/copy-text";
import { LIMITS } from "@runout/domain/league";
import { appLeagueDeps } from "@/components/leagues/app-deps";
import { leagueCalls, newTeamProblems, registerTeam, type MadeTeam, type NewTeamField, type NewTeamForm, type SeasonRef } from "@/components/leagues/calls";
import { takesTeams } from "@/components/leagues/captain";
import { leagueLinkFrom } from "@/components/leagues/invite";
import { copyJoinLink, joinLinkMessage, shareJoinLink } from "@/components/leagues/join-link-share";
import { Choice, Field, Notice, Said } from "@/components/leagues/parts";
import type { LeagueSeason, PublicLeague } from "@/components/leagues/types";
import { useLoad } from "@/components/leagues/use-load";
import { seasonPath, STATUS_WORDS, withoutError } from "@/components/leagues/view";

export default function NewTeam() {
  const params = useLocalSearchParams<{ leagueId?: string; seasonId?: string }>();
  const fromParams = params.leagueId ? leagueLinkFrom(params.leagueId) : null;
  const [picked, setPicked] = useState<{ leagueId: string; seasonId: string | null } | null>(null);
  const seasonFromParams = params.seasonId ? (leagueLinkFrom(params.seasonId)?.leagueId ?? null) : null;
  const target = picked ?? (fromParams ? { leagueId: fromParams.leagueId, seasonId: seasonFromParams } : null);
  const [made, setMade] = useState<MadeTeam | null>(null);

  return (
    <Screen>
      <View className="gap-1">
        <Text variant="h1">Register a team</Text>
        <Text variant="muted">Make a team in a league season and run it from this phone as its captain. No account needed.</Text>
      </View>
      {made ? (
        <Made made={made} />
      ) : target ? (
        <LeagueForm key={`${target.leagueId}:${target.seasonId ?? ""}`} leagueId={target.leagueId} seasonId={target.seasonId} onMade={setMade} onOther={() => setPicked(null)} />
      ) : (
        <FindLeague onFound={setPicked} />
      )}
    </Screen>
  );
}

/** No league named: paste the league's link (or its season page link) to find it. */
function FindLeague({ onFound }: { onFound(t: { leagueId: string; seasonId: string | null }): void }) {
  const [link, setLink] = useState("");
  const [error, setError] = useState<string | null>(null);
  const type = (v: string) => {
    setLink(v);
    // The old error is about the old text.
    setError(null);
  };
  const find = () => {
    const found = leagueLinkFrom(link);
    if (!found) return setError("That isn't a Runout league link. Ask the league's operator for the league page link.");
    setError(null);
    onFound(found);
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Which league?</CardTitle>
        <CardDescription>Paste the league page link the operator shared, or open this screen from the league's season page.</CardDescription>
      </CardHeader>
      <CardContent>
        <Field label="League link" value={link} onChangeText={type} error={error} autoCapitalize="none" autoCorrect={false} keyboardType="url" />
      </CardContent>
      <CardFooter>
        <Button onPress={find} disabled={!link.trim()}>
          <Text>Find the league</Text>
        </Button>
      </CardFooter>
    </Card>
  );
}

function LeagueForm({ leagueId, seasonId, onMade, onOther }: { leagueId: string; seasonId: string | null; onMade(m: MadeTeam): void; onOther(): void }) {
  const { load, again } = useLoad<PublicLeague>(async () => {
    const call = await leagueCalls(appLeagueDeps().api).league(leagueId);
    return call.ok ? { ok: true, data: call.data.league } : call;
  }, [leagueId]);

  if (load.state === "loading") return <Notice title="Loading the league" />;
  if (load.state === "failed") {
    return (
      <>
        <Notice title={load.code === "not-found" ? "This league isn't on Runout" : "Couldn't load the league"} text={load.message} onRetry={load.code === "not-found" ? undefined : again} />
        <Button variant="ghost" onPress={onOther}>
          <Text>Use another league link</Text>
        </Button>
      </>
    );
  }
  const league = load.data;
  const open = league.archived ? [] : league.seasons.filter((s) => takesTeams(s.status) && s.divisions.length > 0);
  const named = seasonId ? league.seasons.find((s) => s.id === seasonId) : undefined;
  if (open.length === 0) {
    if (league.archived) return <Notice title={league.name} text="This league is archived." />;
    if (!named) return <Notice title={league.name} text="No season here is taking new teams right now. Ask the league's operator when sign-ups open." onRetry={again} />;
    // A season that has started (or ended) won't take teams again, so trying again can't help:
    // offer the season itself instead.
    return (
      <>
        <Notice title={league.name} text={`${named.name} is ${STATUS_WORDS[named.status].toLowerCase()}, so it isn't taking new teams.`} />
        <Button variant="outline" onPress={() => router.push(seasonPath(league.id, named.id) as Href)}>
          <Text>{`Go to ${named.name}`}</Text>
        </Button>
      </>
    );
  }
  return <TeamForm league={league} seasons={open} first={named && open.includes(named) ? named.id : open[0].id} onMade={onMade} />;
}

/** The fields that show their own error (the division is a choice that always has one picked). */
const ON_FIELD: readonly NewTeamField[] = ["name", "captain", "phone", "email"];
const CHECK_FIELDS = "Check the fields marked above.";
const EMPTY = { name: "", captain: "", phone: "", email: "" };

function TeamForm({ league, seasons, first, onMade }: { league: PublicLeague; seasons: LeagueSeason[]; first: string; onMade(m: MadeTeam): void }) {
  const [seasonId, setSeasonId] = useState(first);
  const season = seasons.find((s) => s.id === seasonId) ?? seasons[0];
  const [divisionPick, setDivisionPick] = useState<string | null>(null);
  const divisionId = season.divisions.some((d) => d.id === divisionPick) ? (divisionPick as string) : (season.divisions[0]?.id ?? "");
  const [f, setF] = useState(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<NewTeamField, string>>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof EMPTY) => (v: string) => {
    setF((x) => ({ ...x, [k]: v }));
    // An error goes once its field is being fixed (the form fields share the server's names).
    setErrors((e) => withoutError(e, k));
  };
  const ref: SeasonRef = { leagueId: league.id, seasonId: season.id };

  const send = async () => {
    const form: NewTeamForm = { ...f, divisionId };
    // Every problem at once, each on its own field and nowhere else.
    const problems = newTeamProblems(form);
    if (Object.keys(problems).length) {
      setErrors(problems);
      return setMessage(problems.divisionId ?? null);
    }
    setBusy(true);
    setMessage(null);
    const out = await registerTeam(appLeagueDeps(), ref, form);
    setBusy(false);
    if (out.ok) return onMade(out.data);
    const field = out.field && ON_FIELD.includes(out.field as NewTeamField) ? (out.field as NewTeamField) : null;
    setErrors(field ? { [field]: out.message } : {});
    setMessage(field ? null : out.message);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{league.name}</CardTitle>
        <CardDescription>{seasons.length === 1 ? `${season.name} · ${STATUS_WORDS[season.status]}` : "Pick the season your team plays in."}</CardDescription>
      </CardHeader>
      <CardContent className="gap-4">
        {seasons.length > 1 ? <Choice label="Season" options={seasons.map((s) => ({ key: s.id, label: s.name }))} value={season.id} onChange={setSeasonId} /> : null}
        {season.divisions.length > 1 ? (
          <View className="gap-1">
            <Text variant="label">Division</Text>
            <Choice label="Division" options={season.divisions.map((d) => ({ key: d.id, label: d.name }))} value={divisionId} onChange={setDivisionPick} />
          </View>
        ) : null}
        <Field label="Team name" value={f.name} onChangeText={set("name")} error={errors.name} maxLength={LIMITS.nameMax} autoCorrect={false} />
        <Field label="Your name (captain)" value={f.captain} onChangeText={set("captain")} error={errors.captain} autoComplete="name" textContentType="name" />
        <Field label="Your phone" value={f.phone} onChangeText={set("phone")} error={errors.phone} keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber" />
        <Field
          label="Your email (optional)"
          value={f.email}
          onChangeText={set("email")}
          error={errors.email}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          textContentType="emailAddress"
        />
        <Text variant="caption">{"Your phone and email stay private to the league's operator. The league's pages show only names."}</Text>
        <Said text={message ?? (ON_FIELD.some((k) => errors[k]) ? CHECK_FIELDS : null)} tone="error" />
      </CardContent>
      <CardFooter>
        <Button onPress={send} disabled={busy || !divisionId} aria-busy={busy}>
          <Text>{busy ? "Making the team" : "Make the team"}</Text>
        </Button>
      </CardFooter>
    </Card>
  );
}

/**
 * The team is made: its join link to share and its captain code, both shown this once. Share
 * and Copy link work as in the captain's Join link card (join-link-share.ts): closing the share
 * sheet copies nothing, a browser with no share sheet copies the link, and the web build has its
 * own Copy link (a phone has no clipboard without expo-clipboard; there the link is selectable).
 */
function Made({ made }: { made: MadeTeam }) {
  const [said, setSaid] = useState<string | null>(null);
  const share = async () => setSaid(await shareJoinLink(() => Share.share(joinLinkMessage(made.teamName, made.link)), made.link, copyText));
  const copy = async () => setSaid(await copyJoinLink(made.link, copyText));
  return (
    <>
      <Card role="status">
        <CardHeader>
          <CardTitle>{`${made.teamName} is in`}</CardTitle>
          <CardDescription>Players join with this link. Share it with your team only.</CardDescription>
        </CardHeader>
        <CardContent className="gap-2">
          <Text selectable variant="small" className="text-primary">
            {made.link}
          </Text>
          <Said text={said} />
        </CardContent>
        <CardFooter className="flex-wrap">
          <Button onPress={share}>
            <Text>Share the join link</Text>
          </Button>
          {Platform.OS === "web" ? (
            <Button variant="outline" onPress={copy}>
              <Text>Copy link</Text>
            </Button>
          ) : null}
        </CardFooter>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Your captain code</CardTitle>
          <CardDescription>
            {made.kept
              ? "It runs the team: roster and results. This phone keeps it. Write it down too, to run the team from another phone. Keep it private."
              : "This phone couldn't save it. Write it down now: it runs the team and won't be shown again."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Text selectable aria-label="Captain code" className="font-semibold">
            {made.captainCode}
          </Text>
        </CardContent>
      </Card>
      <Button onPress={() => router.replace(made.path as Href)}>
        <Text>Go to the team page</Text>
      </Button>
    </>
  );
}
