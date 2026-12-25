import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import type { AccessReply, DeviceView, RecoveredThing } from "@runout/api/access-contract";
import { LinkRow, StatusLine } from "@/components/account/parts";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { api, route } from "@/lib/api";
import { DEVICE_ID, linkAll, recoverHere } from "@/lib/device-access";
import { phoneAccessDeps } from "@/lib/device-access-app";
import { copyStore } from "@/lib/director/device";
import { directorPath } from "@/lib/director/events-here";
import { useAccount } from "@/lib/use-account";

// /account/devices (docs/decisions/0041-get-my-events-back.md): Get my events back on this
// phone, link the events this phone holds to the account, and remove a device whose keys should
// stop working. Two taps from Me, like the rest of Account.

type Note = { ok: boolean; message: string } | null;

const when = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
};

const pathOf = (t: RecoveredThing) =>
  t.kind === "event"
    ? directorPath(t.id, t.eventKind === "team" ? "team" : "lives")
    : `/leagues/team/${encodeURIComponent(t.leagueId ?? "")}/${encodeURIComponent(t.seasonId ?? "")}/${encodeURIComponent(t.id)}`;

export default function DevicesScreen() {
  const { state } = useAccount();
  const deps = useMemo(() => phoneAccessDeps(), []);
  const [list, setList] = useState<AccessReply | null>(null);
  const [got, setGot] = useState<RecoveredThing[]>([]);
  const [note, setNote] = useState<Note>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [here, setHere] = useState<string | null>(null);
  const ready = state.kind === "ready";

  const reload = useCallback(async () => {
    const r = await api.get<AccessReply>("/access", { auth: "required" });
    if (r.ok) setList(r.data);
    else if (r.code !== "use-legacy") setNote({ ok: false, message: r.message });
    setHere(await copyStore().getItem(DEVICE_ID).catch(() => null));
  }, []);

  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(() => void reload(), 0);
    return () => clearTimeout(t);
  }, [ready, reload]);

  const run = async (step: () => Promise<Note>) => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    try {
      setNote(await step());
      await reload();
    } finally {
      setBusy(false);
    }
  };

  const getBack = () =>
    run(async () => {
      const r = await recoverHere(deps);
      if (r.ok) setGot([...r.events, ...r.teams]);
      return { ok: r.ok, message: r.message };
    });
  const linkHere = () => run(async () => linkAll(deps));
  const remove = (d: DeviceView) =>
    run(async () => {
      const r = await api.delete<{ removed: true }>(route`/access/devices/${d.id}`, undefined, { auth: "required" });
      setRemoving(null);
      if (!r.ok) return { ok: false, message: r.message };
      return { ok: true, message: d.id === here ? "Removed this phone. Its device keys stopped working; events made here still work." : "Removed. That device's keys stopped working." };
    });

  if (!ready) {
    return (
      <Screen className="pt-4">
        <Text variant="h1">Your events on other devices</Text>
        <Card>
          <CardContent className="gap-3 pt-6">
            <Text>Sign in to get back the events and teams you made on another phone or browser.</Text>
            <Button onPress={() => router.push("/account/sign-in")}>
              <Text>Sign in</Text>
            </Button>
          </CardContent>
        </Card>
      </Screen>
    );
  }

  const owned = list?.owned ?? [];
  return (
    <Screen className="pt-4">
      <Text variant="h1">Your events on other devices</Text>
      <Card>
        <CardHeader>
          <CardTitle>Get my events back</CardTitle>
          <CardDescription>
            Events and teams you make while signed in are linked to your account. This phone gets its own keys for them. People you gave a director link keep exactly what you gave them.
          </CardDescription>
        </CardHeader>
        <CardContent className="gap-3">
          <Text variant="muted">
            {owned.length === 0 ? "Nothing is linked to your account yet." : `Linked to your account: ${owned.length} ${owned.length === 1 ? "thing" : "things"}.`}
          </Text>
          <Button disabled={busy} onPress={() => void getBack()}>
            <Text>Get my events back</Text>
          </Button>
          <Button variant="outline" disabled={busy} onPress={() => void linkHere()}>
            <Text>Link this phone&apos;s events</Text>
          </Button>
          <StatusLine step={note} />
        </CardContent>
        {got.map((t) => (
          <LinkRow key={`${t.kind}:${t.id}`} label={t.name || (t.kind === "event" ? "Event" : "Team")} href={pathOf(t)} detail={t.kind === "event" ? "Event" : `Team in ${t.leagueName ?? "a league"}`} />
        ))}
      </Card>
      {list && list.devices.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Your devices</CardTitle>
            <CardDescription>Removing one stops its keys at once. Events made on it still work there.</CardDescription>
          </CardHeader>
          <CardContent className="gap-4">
            {list.devices.map((d) => (
              <View key={d.id} className="gap-2">
                <Text>
                  {d.kind === "phone" ? "Phone" : "Browser"}
                  {d.id === here ? " (this phone)" : ""}
                </Text>
                <Text variant="muted">
                  Added {when(d.createdAt)}, last used {when(d.lastUsedAt)}
                </Text>
                {removing === d.id ? (
                  <View className="flex-row gap-2" role="group" aria-label="Remove this device?">
                    <Button variant="destructive" size="sm" disabled={busy} onPress={() => void remove(d)}>
                      <Text>Remove</Text>
                    </Button>
                    <Button variant="outline" size="sm" disabled={busy} onPress={() => setRemoving(null)}>
                      <Text>Keep</Text>
                    </Button>
                  </View>
                ) : (
                  <Button variant="outline" size="sm" disabled={busy} onPress={() => setRemoving(d.id)}>
                    <Text>Remove</Text>
                  </Button>
                )}
              </View>
            ))}
          </CardContent>
        </Card>
      ) : null}
    </Screen>
  );
}
