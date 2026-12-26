import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import type { AccessReply, DeviceView, RecoveredThing } from "@runout/api/access-contract";
import { LinkRow, StatusLine } from "@/components/account/parts";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { api, route } from "@/lib/api";
import { DEVICE_ID, deviceName, linkAll, linkOne, OTHER_WARNING, ownedLine, recoverHere, type Other } from "@/lib/device-access";
import { phoneAccessDeps } from "@/lib/device-access-app";
import { copyStore } from "@/lib/director/device";
import { directorPath } from "@/lib/director/events-here";
import { useAccount } from "@/lib/use-account";
import { runLeaguePath } from "@/components/leagues/operator";

// /account/devices (docs/decisions/0041-get-my-events-back.md): Get my events back on this
// phone, link the events this phone holds to the account, and remove a device whose keys should
// stop working. Two taps from Me, like the rest of Account.

type Note = { ok: boolean; message: string } | null;

const when = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
};

const pathOf = (t: RecoveredThing) =>
  t.kind === "event"
    ? directorPath(t.id, t.eventKind === "team" ? "team" : "lives")
    : t.kind === "league"
      ? runLeaguePath(t.id)
      : `/leagues/team/${encodeURIComponent(t.leagueId ?? "")}/${encodeURIComponent(t.seasonId ?? "")}/${encodeURIComponent(t.id)}`;

const detailOf = (t: RecoveredThing) => (t.kind === "event" ? "Event" : t.kind === "league" ? "League you run" : `Team in ${t.leagueName ?? "a league"}`);
const nameOf = (t: RecoveredThing) => t.name || (t.kind === "event" ? "Event" : t.kind === "league" ? "League" : "Team");

export default function DevicesScreen() {
  const { state } = useAccount();
  const deps = useMemo(() => phoneAccessDeps(), []);
  const [list, setList] = useState<AccessReply | null>(null);
  const [got, setGot] = useState<RecoveredThing[]>([]);
  const [note, setNote] = useState<Note>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [here, setHere] = useState<string | null>(null);
  const [others, setOthers] = useState<Other[]>([]);
  // One step at a time: busy state is stale inside a second quick tap, so a ref guards it.
  const running = useRef(false);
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
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setNote(null);
    try {
      setNote(await step());
      await reload();
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  const getBack = () =>
    run(async () => {
      const r = await recoverHere(deps);
      if (r.ok) setGot([...r.events, ...r.leagues, ...r.teams]);
      return { ok: r.ok, message: r.message };
    });
  const linkHere = () =>
    run(async () => {
      const r = await linkAll(deps);
      setOthers(r.others);
      return { ok: r.ok, message: r.message };
    });
  const linkThis = (o: Other) =>
    run(async () => {
      const r = await linkOne(deps, o.kind, o.id);
      setOthers((all) => all.filter((x) => !(x.kind === o.kind && x.id === o.id)));
      return r;
    });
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
            Events, leagues and teams you make while signed in are linked to your account. This phone gets its own keys for them. People you gave a director link keep exactly what you gave them.
          </CardDescription>
        </CardHeader>
        <CardContent className="gap-3">
          <Text variant="muted">
            {ownedLine(owned)}
          </Text>
          <Button disabled={busy} onPress={() => void getBack()}>
            <Text>Get my events back</Text>
          </Button>
          <Button variant="outline" disabled={busy} onPress={() => void linkHere()}>
            <Text>Link this phone&apos;s events</Text>
          </Button>
          <StatusLine step={note} />
          {others.length > 0 ? (
            <View className="gap-3">
              <Text variant="muted">{OTHER_WARNING}</Text>
              {others.map((o) => (
                <View key={`${o.kind}:${o.id}`} className="flex-row items-center justify-between gap-2">
                  <Text className="flex-1">{o.name || (o.kind === "event" ? "Event" : "Team")}</Text>
                  <Button variant="outline" size="sm" disabled={busy} onPress={() => void linkThis(o)}>
                    <Text>Link</Text>
                  </Button>
                </View>
              ))}
            </View>
          ) : null}
        </CardContent>
        {got.map((t) => (
          <LinkRow key={`${t.kind}:${t.id}`} label={nameOf(t)} href={pathOf(t)} detail={detailOf(t)} />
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
                <Text>{deviceName(d, here)}</Text>
                <Text variant="muted">
                  Added {when(d.createdAt)}, last used {when(d.lastUsedAt)}
                </Text>
                {removing === d.id ? (
                  <View className="gap-2" role="group" aria-label={`Remove ${deviceName(d, here)}? Its keys stop working now.`}>
                    <Text>Remove {deviceName(d, here)}? Its keys stop working now.</Text>
                    <View className="flex-row gap-2">
                      <Button variant="destructive" size="sm" disabled={busy} onPress={() => void remove(d)}>
                        <Text>Remove</Text>
                      </Button>
                      <Button variant="outline" size="sm" disabled={busy} onPress={() => setRemoving(null)}>
                        <Text>Keep</Text>
                      </Button>
                    </View>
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
