// /drills: practice in the phone app (PL12, X5). Three sections: the drill library (built-in
// drills, then the player's own), the practice log, and progress per drill. Signed out, the
// built-in library still shows; the rest asks for a sign-in and sends nothing.
import { useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import type { Skill } from "@runout/domain/drills";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { Chip, DrillCard, Notice, ProgressCard, Segments, SessionCard, SignInCard, practice, useLoad } from "@/components/drills/parts";
import { SKILLS, SKILL_NAMES, builtInLibrary, drillsOf, ownCountLine } from "@/components/drills/logic";
import { useSession } from "@/lib/use-session";

type Section = "library" | "log" | "progress";
const SECTIONS = [
  { value: "library", label: "Drills" },
  { value: "log", label: "Log" },
  { value: "progress", label: "Progress" },
] as const;

export default function DrillsScreen() {
  const session = useSession();
  const signedIn = session.status === "in";
  const [section, setSection] = useState<Section>("library");
  const router = useRouter();
  return (
    <Screen>
      <View className="gap-1">
        <Text variant="h1">Drills</Text>
        <Text variant="muted">Practise with a plan, log your scores and watch them move.</Text>
      </View>
      <Segments value={section} options={SECTIONS} onChange={setSection} />
      {section === "library" ? <Library signedIn={signedIn} /> : null}
      {section === "log" ? signedIn ? <Log /> : <SignInCard what="log your practice" /> : null}
      {section === "progress" ? signedIn ? <Progress /> : <SignInCard what="see your progress" /> : null}
      <View className="flex-row flex-wrap gap-2">
        <Button variant="outline" onPress={() => router.push("/drills/open")}>
          <Text>Open a shared drill</Text>
        </Button>
        {signedIn ? (
          <Button variant="ghost" onPress={() => router.push("/drills/data")}>
            <Text>Export or delete my practice</Text>
          </Button>
        ) : null}
      </View>
    </Screen>
  );
}

function Library({ signedIn }: { signedIn: boolean }) {
  const router = useRouter();
  const [skill, setSkill] = useState<Skill | null>(null);
  const { loaded } = useLoad(signedIn ? practice.library : null);
  const drills = signedIn ? (loaded.state === "ok" ? loaded.data.drills : []) : builtInLibrary();
  return (
    <View className="gap-4">
      {signedIn ? (
        <Button onPress={() => router.push("/drills/new")}>
          <Text>New drill</Text>
        </Button>
      ) : (
        <SignInCard what="make your own drills" />
      )}
      <View role="radiogroup" aria-label="Skill" className="flex-row flex-wrap gap-2">
        <Chip label="All" selected={skill === null} onPress={() => setSkill(null)} />
        {SKILLS.map((s) => (
          <Chip key={s} label={SKILL_NAMES[s]} selected={skill === s} onPress={() => setSkill(s)} />
        ))}
      </View>
      {signedIn && loaded.state === "loading" ? <Text variant="muted">Loading your drills</Text> : null}
      {signedIn && loaded.state === "error" ? <Notice tone="danger">{loaded.message}</Notice> : null}
      <View className="gap-3" aria-label="Drill library">
        {drillsOf(drills, skill).map((d) => (
          <DrillCard key={d.id} drill={d} />
        ))}
      </View>
      {signedIn && loaded.state === "ok" ? <Text variant="caption">{ownCountLine(loaded.data.drills, loaded.data.limit)}</Text> : null}
    </View>
  );
}

function Log() {
  const router = useRouter();
  const { loaded, reload } = useLoad(practice.sessions);
  const [note, setNote] = useState<string | null>(null);
  return (
    <View className="gap-4">
      <Button onPress={() => router.push("/drills/log")}>
        <Text>Log a session</Text>
      </Button>
      {note ? <Notice tone="danger">{note}</Notice> : null}
      {loaded.state === "loading" ? <Text variant="muted">Loading your sessions</Text> : null}
      {loaded.state === "error" ? <Notice tone="danger">{loaded.message}</Notice> : null}
      {loaded.state === "ok" && loaded.data.sessions.length === 0 ? <Text variant="muted">No sessions yet. Pick a drill, practise it, then log how you did.</Text> : null}
      {loaded.state === "ok"
        ? loaded.data.sessions.map((s) => (
            <SessionCard
              key={s.id}
              session={s}
              onDelete={async () => {
                const r = await practice.deleteSession(s.id);
                setNote(r.ok ? null : r.message);
                await reload();
              }}
            />
          ))
        : null}
    </View>
  );
}

function Progress() {
  const { loaded } = useLoad(practice.progress);
  if (loaded.state === "loading") return <Text variant="muted">Loading your progress</Text>;
  if (loaded.state === "error") return <Notice tone="danger">{loaded.message}</Notice>;
  if (loaded.data.drills.length === 0) return <Text variant="muted">No scores yet. Log a session and your progress shows here.</Text>;
  return (
    <View className="gap-3" aria-label="Progress by drill">
      {loaded.data.drills.map((p) => (
        <ProgressCard key={`${p.drillId}:${p.drillName}`} progress={p} />
      ))}
    </View>
  );
}
