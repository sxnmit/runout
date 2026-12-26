// The captain's tools on a team page: rename the team, share or replace its join link, set
// each player's role, take a player off, and withdraw the team. Shown only when this phone
// holds the team's captain code and the server took it (captain.ts, captainState). Each step
// that can't be undone asks once more first. Every call goes through calls.ts. Each card shows
// its own result right under the button that was pressed, so an error is never off screen.
// After a change the server's answer goes to the page (onChanged) and on the screen at once,
// so an old name, role, removed player or dead join link never shows while the page reads
// again. A confirm step brings itself into view when it opens (Reveal). Each player's role is a
// badge, and Remove is an outlined danger button (solid red only in its confirm), so neither
// reads as plain text. The row this phone joined as says "(on this phone)", not "(you)": a
// shared phone (a captain who also joined a teammate) holds the last player who joined there,
// who may not be the person holding it. Share and Copy link work as on the "team is in" screen
// (join-link-share.ts).

import { router, type Href } from "expo-router";
import { useState } from "react";
import { Platform, Share, View } from "react-native";
import { Badge } from "@/components/finder/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { copyText } from "@/lib/copy-text";
import { LIMITS } from "@runout/domain/league";
import { CARRY_WORDS } from "@runout/domain/league-carry";
import { appLeagueDeps } from "./app-deps.ts";
import { newJoinLink, removePlayer, renameTeam, setPlayerRole, withdrawTeam, type TeamRef } from "./calls.ts";
import { rosterButtons, withdrawWords, WITHDRAWN_HREF, type CaptainChange } from "./captain.ts";
import { inviteLink } from "./invite.ts";
import { copyJoinLink, joinLinkMessage, shareJoinLink } from "./join-link-share.ts";
import { Field, Said } from "./parts.tsx";
import { Reveal } from "./reveal-view.tsx";
import type { RosterEntry, SeasonStatus, TeamView } from "./types.ts";

type Props = {
  teamRef: TeamRef;
  team: TeamView;
  seasonStatus: SeasonStatus;
  /** The join code this phone kept (when it made the team or the last new link), else null. */
  joinCode: string | null;
  /** This phone's own place on the roster, if it has one. */
  myRosterId: string | null;
  /** A change went through: show the server's answer now, and read the page again. */
  onChanged(change: CaptainChange): void;
};

/** A card's result: what went wrong, or what just happened. */
type Note = { tone: "info" | "error"; text: string } | null;

/** A card's result, drawn inside that card under its buttons (where the person just pressed). */
function cardNote(note: Note) {
  return note ? (
    <CardContent>
      <Said text={note.text} tone={note.tone} />
    </CardContent>
  ) : null;
}

export function CaptainTools({ teamRef, team, seasonStatus, joinCode, myRosterId, onChanged }: Props) {
  return (
    <View className="gap-3">
      <View className="gap-1">
        <Text variant="h2">{"Captain's tools"}</Text>
        <Text variant="muted">Only phones with this team's captain code see these.</Text>
      </View>
      <Roster teamRef={teamRef} team={team} seasonStatus={seasonStatus} myRosterId={myRosterId} onChanged={onChanged} />
      {team.withdrawn ? null : <JoinLink teamRef={teamRef} teamName={team.name} joinCode={joinCode} onChanged={onChanged} />}
      <Rename teamRef={teamRef} name={team.name} onChanged={onChanged} />
      {team.withdrawn ? (
        <Card>
          <CardHeader>
            <CardTitle>Withdrawn</CardTitle>
            <CardDescription>This team has withdrawn from the season. Its unplayed matches are forfeits.</CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <Withdraw teamRef={teamRef} teamName={team.name} seasonStatus={seasonStatus} onChanged={onChanged} />
      )}
    </View>
  );
}

type Part = { teamRef: TeamRef; onChanged(change: CaptainChange): void };

/** The roster, with each player's role and Remove (asked once more) as the server allows them. */
/**
 * A new captain code (decision 0048 D-N03), shown this once with Copy and Done: after a captain
 * came off or stepped down (`kept` says whether this phone holds it now), or after this phone's
 * captain left the team (`kept` null: a phone that left keeps no code, so it's only to pass on).
 */
export function NewCodeCard({ code, said, kept, onDone }: { code: string; said: string; kept: boolean | null; onDone(): void }) {
  const [copied, setCopied] = useState<string | null>(null);
  return (
    <CardContent className="gap-2" aria-label="New captain code">
      <Text className="font-semibold">New captain code</Text>
      <Text variant="small">{said}</Text>
      <Text selectable aria-label="The team's new captain code" className="font-semibold">
        {code}
      </Text>
      {kept === null ? null : <Text variant="caption">{kept ? CARRY_WORDS.codeKept : CARRY_WORDS.codeNotKept}</Text>}
      <View className="flex-row flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          onPress={async () => setCopied((await copyText(code)) === "copied" ? "New captain code copied." : "Couldn't copy. Press and hold the code to copy it.")}
        >
          <Text>Copy code</Text>
        </Button>
        <Button size="sm" onPress={onDone}>
          <Text>Done</Text>
        </Button>
      </View>
      {copied ? <Said text={copied} tone="info" /> : null}
    </CardContent>
  );
}

function Roster({ teamRef, team, seasonStatus, myRosterId, onChanged }: Part & { team: TeamView; seasonStatus: SeasonStatus; myRosterId: string | null }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  // The result goes on the row it is about; a row that is gone (removed) has it under the roster.
  const [note, setNote] = useState<{ row: string; tone: "info" | "error"; text: string } | null>(null);
  const onNote = (row: string, n: NonNullable<Note>) => setNote({ row, ...n });
  // A new captain code after a captain came off or stepped down (decision 0048 D-N03), shown this once.
  // `after`: the change to report once the page may read again with the new code.
  const [fresh, setFresh] = useState<{ code: string; said: string; kept: boolean; after: CaptainChange } | null>(null);
  // A code this phone couldn't keep stays on screen until Done: reading the page again with the
  // old code, which no longer works, would take these tools (and the code) off the screen.
  const showCode = (code: { captainCode: string; kept: boolean } | undefined, said: string, after: CaptainChange) => {
    if (code) setFresh({ code: code.captainCode, said, kept: code.kept, after });
    if (!code || code.kept) onChanged(after);
  };
  const deps = appLeagueDeps();
  const changeRole = async (p: RosterEntry, to: "captain" | "player") => {
    setBusy(p.id);
    const out = await setPlayerRole(deps, teamRef, p.id, to);
    setBusy(null);
    onNote(
      p.id,
      out.ok
        ? { tone: "info", text: to === "captain" ? `${p.name} is now a captain. Send them the captain code so they can use these tools.` : `${p.name} is now a player.` }
        : { tone: "error", text: out.message },
    );
    if (out.ok) showCode(out.data.newCode, CARRY_WORDS.captainSteppedDown(p.name), { kind: "team", team: out.data.team });
  };
  const remove = async (p: RosterEntry) => {
    setBusy(p.id);
    const out = await removePlayer(deps, teamRef, p.id);
    setBusy(null);
    setAsking(null);
    onNote(p.id, out.ok ? { tone: "info", text: `${p.name} is off the roster.` } : { tone: "error", text: out.message });
    if (out.ok) showCode(out.data, CARRY_WORDS.captainRemoved(p.name), { kind: "removed", rosterId: p.id });
  };
  const doneWithCode = () => {
    if (fresh && !fresh.kept) onChanged(fresh.after);
    setFresh(null);
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Roster</CardTitle>
        <CardDescription>{`${team.roster.length} ${team.roster.length === 1 ? "player" : "players"}. A team can have more than one captain. A new captain also needs the captain code from you to use these tools.`}</CardDescription>
      </CardHeader>
      <CardContent className="gap-3">
        {team.roster.map((p) => {
          const b = rosterButtons(p, team.roster, seasonStatus);
          const me = p.id === myRosterId;
          return (
            <View key={p.id} className="gap-2 border-b border-border pb-3">
              <View className="min-h-11 flex-row items-center justify-between gap-2">
                <Text className="flex-1 font-semibold">{me ? `${p.name} (on this phone)` : p.name}</Text>
                <Badge variant={p.role === "captain" ? "default" : "outline"}>
                  <Text>{p.role === "captain" ? "Captain" : "Player"}</Text>
                </Badge>
              </View>
              {b.note ? <Text variant="caption">{b.note}</Text> : null}
              {asking === p.id ? (
                <Reveal className="gap-2">
                  <Text variant="small">{me
                      ? `Take ${p.name} off ${team.name}? ${p.name} joined on this phone. To come back they need the join link again. The captain code stays on this phone.`
                      : `Take ${p.name} off ${team.name}? To come back they need the join link again.`}</Text>
                  <View className="flex-row flex-wrap gap-2">
                    <Button variant="destructive" size="sm" onPress={() => remove(p)} disabled={busy === p.id} aria-busy={busy === p.id}>
                      <Text>{busy === p.id ? "Removing" : `Remove ${p.name}`}</Text>
                    </Button>
                    <Button variant="ghost" size="sm" onPress={() => setAsking(null)} disabled={busy === p.id}>
                      <Text>Keep</Text>
                    </Button>
                  </View>
                </Reveal>
              ) : (
                <View className="flex-row flex-wrap gap-2">
                  {b.role ? (
                    <Button variant="outline" size="sm" onPress={() => b.role && changeRole(p, b.role.to)} disabled={busy !== null} aria-busy={busy === p.id}>
                      <Text>{busy === p.id ? "Saving" : b.role.label}</Text>
                    </Button>
                  ) : null}
                  {b.remove ? (
                    // Outlined, red-edged and red-worded (the kit's danger button, like the web's
                    // .btn.danger): plainly a button on every row without a solid red block on each.
                    // The solid red is kept for the confirm step's Remove.
                    <Button variant="outline" size="sm" className="border-destructive" onPress={() => setAsking(p.id)} disabled={busy !== null}>
                      <Text className="text-destructive">Remove</Text>
                    </Button>
                  ) : null}
                </View>
              )}
              {note?.row === p.id ? <Said text={note.text} tone={note.tone} /> : null}
            </View>
          );
        })}
      </CardContent>
      {note && !team.roster.some((p) => p.id === note.row) ? cardNote(note) : null}
      {fresh ? <NewCodeCard code={fresh.code} said={fresh.said} kept={fresh.kept} onDone={doneWithCode} /> : null}
    </Card>
  );
}

/** Share opens the share sheet (closing it copies nothing); with none, it copies the link (join-link-share.ts). */
async function shareInvite(teamName: string, link: string): Promise<Note> {
  const said = await shareJoinLink(() => Share.share(joinLinkMessage(teamName, link)), link, copyText);
  return said ? { tone: "info", text: said } : null;
}

/** Copies the link (web build), and says so, or says to copy it by hand. */
async function copyInvite(link: string): Promise<NonNullable<Note>> {
  return { tone: "info", text: await copyJoinLink(link, copyText) };
}

/** The team's join link: share it, or make a new one (the old one stops working, so it asks first). */
function JoinLink({ teamRef, teamName, joinCode, onChanged }: Part & { teamName: string; joinCode: string | null }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, onNote] = useState<Note>(null);
  // The code this card just made: shown at once, before the page reads again, so the old
  // (dead) link is never on screen to share.
  const [made, setMade] = useState<string | null>(null);
  const code = made ?? joinCode;
  const link = code ? inviteLink(code) : null;
  const make = async () => {
    setBusy(true);
    const out = await newJoinLink(appLeagueDeps(), teamRef);
    setBusy(false);
    setAsking(false);
    if (!out.ok) return onNote({ tone: "error", text: out.message });
    setMade(out.data.joinCode);
    onNote({ tone: "info", text: out.data.kept ? "New join link made. The old one no longer works." : `New join link made, but this phone couldn't save it. Copy it now: ${out.data.link}` });
    onChanged({ kind: "join-code", joinCode: out.data.joinCode });
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Join link</CardTitle>
        <CardDescription>
          {link ? "Players join with this link. Share it with your team only." : "This phone doesn't have the team's join link. Make a new one to share it from here."}
        </CardDescription>
      </CardHeader>
      {link ? (
        <CardContent>
          <Text selectable variant="small" className="text-primary">
            {link}
          </Text>
        </CardContent>
      ) : null}
      <CardFooter className="flex-wrap">
        {asking ? (
          // w-full: in the footer's row the question must wrap at the card's width, not run off it.
          <Reveal className="w-full gap-2">
            <Text variant="small">Make a new join link? The old link stops working at once, also for anyone you already sent it to.</Text>
            <View className="flex-row flex-wrap gap-2">
              <Button onPress={make} disabled={busy} aria-busy={busy}>
                <Text>{busy ? "Making" : "Make a new link"}</Text>
              </Button>
              <Button variant="ghost" onPress={() => setAsking(false)} disabled={busy}>
                <Text>Keep the old one</Text>
              </Button>
            </View>
          </Reveal>
        ) : (
          <>
            {link ? (
              <Button
                disabled={busy}
                onPress={async () => {
                  onNote(await shareInvite(teamName, link));
                }}
              >
                <Text>Share link</Text>
              </Button>
            ) : null}
            {link && Platform.OS === "web" ? (
              // The web build: a browser's clipboard. A phone has none without expo-clipboard; there the link is selectable.
              <Button variant="outline" disabled={busy} onPress={async () => onNote(await copyInvite(link))}>
                <Text>Copy link</Text>
              </Button>
            ) : null}
            <Button
              variant="outline"
              onPress={() => {
                onNote(null);
                setAsking(true);
              }}
            >
              <Text>New link</Text>
            </Button>
          </>
        )}
      </CardFooter>
      {cardNote(note)}
    </Card>
  );
}

function Rename({ teamRef, name, onChanged }: Part & { name: string }) {
  const [value, setValue] = useState(name);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, onNote] = useState<Note>(null);
  const same = value.trim() === name;
  const save = async () => {
    setBusy(true);
    const out = await renameTeam(appLeagueDeps(), teamRef, value);
    setBusy(false);
    if (!out.ok) {
      // A name the server won't take shows on the field; anything else (offline, a dead code) under the button.
      const onField = out.field === "name" || out.code === "refused";
      setError(onField ? out.message : null);
      return onNote(onField ? null : { tone: "error", text: out.message });
    }
    setError(null);
    onNote({ tone: "info", text: `The team is now ${out.data.name}.` });
    onChanged({ kind: "team", team: out.data });
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Team name</CardTitle>
      </CardHeader>
      <CardContent>
        <Field label="Team name" value={value} onChangeText={setValue} error={error} maxLength={LIMITS.nameMax} autoCorrect={false} />
      </CardContent>
      <CardFooter>
        <Button variant="outline" onPress={save} disabled={busy || same || !value.trim()} aria-busy={busy}>
          <Text>{busy ? "Saving" : "Rename the team"}</Text>
        </Button>
      </CardFooter>
      {cardNote(note)}
    </Card>
  );
}

/** Withdraw the team, asked once more with what it will do now. */
function Withdraw({ teamRef, teamName, seasonStatus, onChanged }: Part & { teamName: string; seasonStatus: SeasonStatus }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, onNote] = useState<Note>(null);
  const words = withdrawWords(seasonStatus, teamName);
  if (!words) return null;
  const go = async () => {
    setBusy(true);
    const out = await withdrawTeam(appLeagueDeps(), teamRef);
    setBusy(false);
    setAsking(false);
    if (!out.ok) return onNote({ tone: "error", text: out.message });
    if (out.data.removed) return router.replace(WITHDRAWN_HREF as Href);
    onNote({ tone: "info", text: `${teamName} has withdrawn.` });
    onChanged({ kind: "withdrawn" });
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Withdraw the team</CardTitle>
        <CardDescription>{asking ? words.ask : "Take the team out of this season."}</CardDescription>
      </CardHeader>
      <CardFooter className="flex-wrap">
        {asking ? (
          <Reveal className="flex-row flex-wrap gap-2">
            <Button variant="destructive" onPress={go} disabled={busy} aria-busy={busy}>
              <Text>{busy ? "Withdrawing" : words.button}</Text>
            </Button>
            <Button variant="ghost" onPress={() => setAsking(false)} disabled={busy}>
              <Text>Stay in</Text>
            </Button>
          </Reveal>
        ) : (
          <Button
            variant="outline"
            onPress={() => {
              onNote(null);
              setAsking(true);
            }}
          >
            <Text>Withdraw the team</Text>
          </Button>
        )}
      </CardFooter>
      {cardNote(note)}
    </Card>
  );
}
