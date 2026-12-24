// /drills/<library id>: one drill (X1, X2). Its set-up and goal, a button to log a session
// with it, and for the player's own drills: edit, share by link and delete.
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Share, View } from "react-native";
import type { LibraryDrill } from "@runout/domain/drills";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { DrillEditor } from "@/components/drills/drill-editor";
import { ConfirmDelete, Notice, Pill, practice, useLoad } from "@/components/drills/parts";
import { KIND_NAMES, LEVEL_NAMES, SKILL_NAMES, builtInLibrary, scoringLabel, shareUrl } from "@/components/drills/logic";
import { useSession } from "@/lib/use-session";

export default function DrillScreen() {
  const { id: raw } = useLocalSearchParams<{ id: string }>();
  const id = decodeURIComponent(String(raw ?? ""));
  const session = useSession();
  const signedIn = session.status === "in";
  const router = useRouter();
  const { loaded, reload } = useLoad(signedIn ? practice.library : null);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const drills = signedIn && loaded.state === "ok" ? loaded.data.drills : builtInLibrary();
  const drill = drills.find((d) => d.id === id) ?? null;
  const waiting = signedIn && loaded.state === "loading" && !drill;
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/drills"));

  if (waiting)
    return (
      <Screen>
        <Text variant="muted">Loading the drill</Text>
      </Screen>
    );
  if (!drill)
    return (
      <Screen>
        <Text variant="h1">Drill not found</Text>
        <Notice tone={loaded.state === "error" ? "danger" : "quiet"}>{loaded.state === "error" ? loaded.message : "This drill isn't in your library. It may have been deleted."}</Notice>
        <Button variant="outline" onPress={() => router.replace("/drills")}>
          <Text>Back to drills</Text>
        </Button>
      </Screen>
    );

  const own = drill.kind === "custom";
  return (
    <Screen>
      <View className="gap-2">
        <Pill tone={own ? "accent" : "quiet"}>{own ? "Yours" : "Built in"}</Pill>
        <Text variant="h1">{drill.name}</Text>
        <Text variant="muted">
          {SKILL_NAMES[drill.skill]} · {LEVEL_NAMES[drill.level]} · {scoringLabel(drill)}
        </Text>
      </View>
      {editing ? (
        <DrillEditor
          drill={drill}
          id={drill.id}
          onSaved={async () => {
            setEditing(false);
            await reload();
          }}
          onCancel={() => setEditing(false)}
        />
      ) : (
        <DrillText drill={drill} />
      )}
      <Button onPress={() => router.push(`/drills/log?drill=${encodeURIComponent(drill.id)}`)}>
        <Text>{signedIn ? "Log a session with this drill" : "Sign in to log your score"}</Text>
      </Button>
      {own && !editing ? (
        <>
          <ShareCard drill={drill} onChanged={reload} />
          {error ? <Notice tone="danger">{error}</Notice> : null}
          <View className="flex-row flex-wrap gap-2">
            <Button variant="outline" onPress={() => setEditing(true)}>
              <Text>Edit</Text>
            </Button>
            <ConfirmDelete
              question={`Delete ${drill.name}? Your past scores for it stay in your sessions and progress.`}
              action="Delete drill"
              onConfirm={async () => {
                const r = await practice.deleteDrill(drill.id);
                if (r.ok) leave();
                else setError(r.message);
              }}
            />
          </View>
        </>
      ) : null}
    </Screen>
  );
}

function DrillText({ drill }: { drill: LibraryDrill }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Set-up</CardTitle>
      </CardHeader>
      <CardContent className="gap-4">
        <Text>{drill.setup}</Text>
        {drill.goal ? (
          <View className="gap-1">
            <Text variant="label">Goal</Text>
            <Text>{drill.goal}</Text>
          </View>
        ) : null}
        <View className="gap-1">
          <Text variant="label">Scoring</Text>
          <Text variant="muted">
            {KIND_NAMES[drill.scoreKind]}
            {drill.outOf !== null ? `, ${scoringLabel(drill).toLowerCase()}` : ""}
          </Text>
        </View>
      </CardContent>
    </Card>
  );
}

/** The share link (X2): off, or on with a link anyone can open to see the drill and save a copy. */
function ShareCard({ drill, onChanged }: { drill: LibraryDrill; onChanged: () => Promise<void> }) {
  const [link, setLink] = useState<string | null>(null);
  const [note, setNote] = useState<{ tone: "quiet" | "danger"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const set = async (shared: boolean, newLink = false) => {
    setBusy(true);
    const r = await practice.share(drill.id, shared, newLink);
    setBusy(false);
    if (!r.ok) return setNote({ tone: "danger", text: r.message });
    setLink(r.data.token ? shareUrl(r.data.token) : null);
    if (shared !== drill.shared || newLink) {
      setNote({ tone: "quiet", text: r.data.token ? (newLink ? "New link made. The old one no longer works." : "Anyone with this link can see the drill and save a copy.") : "Sharing is off. The link no longer works." });
      await onChanged();
    }
  };

  // A drill that is already shared: read its link (turning sharing on keeps the link it has).
  useEffect(() => {
    let live = true;
    if (drill.shared)
      void practice.share(drill.id, true).then((r) => {
        if (live && r.ok && r.data.token) setLink(shareUrl(r.data.token));
      });
    return () => {
      live = false;
    };
  }, [drill.id, drill.shared]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Share by link</CardTitle>
        <CardDescription>{link ? "Anyone with the link can read this drill and save their own copy. They never see who you are." : "Sharing is off."}</CardDescription>
      </CardHeader>
      {link ? (
        <CardContent>
          <Text selectable variant="small" className="text-primary">
            {link}
          </Text>
        </CardContent>
      ) : null}
      {note ? (
        <CardContent>
          <Notice tone={note.tone}>{note.text}</Notice>
        </CardContent>
      ) : null}
      <CardFooter className="flex-wrap">
        {link ? (
          <>
            <Button onPress={() => void Share.share({ message: `${drill.name}: ${link}`, url: link }).catch(() => setNote({ tone: "quiet", text: "Copy the link above to share it." }))}>
              <Text>Share link</Text>
            </Button>
            <Button variant="outline" disabled={busy} onPress={() => void set(true, true)}>
              <Text>New link</Text>
            </Button>
            <Button variant="ghost" disabled={busy} onPress={() => void set(false)}>
              <Text>Turn off</Text>
            </Button>
          </>
        ) : (
          <Button variant="outline" disabled={busy} onPress={() => void set(true)}>
            <Text>Turn on a share link</Text>
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}
