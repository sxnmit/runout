// /venues: the hall finder (journeys V1 by city, V2 near me). The same search as the web finder
// (GET /api/v1/finder), nearest first near you, by name in a city.
import type { FinderReply } from "@runout/api/venue-finder-contract";
import { useCallback, useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { fetchHalls, problemOf, type Search } from "@/components/finder/data";
import { HallRow } from "@/components/finder/hall-row";
import { openingCity, rememberCity } from "@/components/finder/last-city";
import { SearchPanel } from "@/components/finder/search-panel";
import { Empty, Loading, Problem } from "@/components/finder/states";
import { ListCard } from "@/components/pool/bits";
import { Screen } from "@/components/screen";
import { Text } from "@/components/ui/text";
import { api } from "@/lib/api";
import { deviceStore } from "@/lib/device-store";

type Load = { kind: "idle" } | { kind: "loading" } | { kind: "ready"; reply: FinderReply } | { kind: "error"; message: string };

export default function HallsScreen() {
  const [search, setSearch] = useState<Search | null>(null);
  const [load, setLoad] = useState<Load>({ kind: "idle" });
  const [notice, setNotice] = useState<string | null>(null);
  const [startCity, setStartCity] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);

  // `remember` is off for the city the screen opens on, so only a city the person typed is kept.
  const run = useCallback(async (s: Search, remember = true) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setSearch(s);
    setNotice(null);
    setLoad({ kind: "loading" });
    const r = await fetchHalls(api, s, controller.signal);
    if (controller.signal.aborted) return;
    if (!r.ok) return setLoad({ kind: "error", message: problemOf(r, "halls") });
    setLoad({ kind: "ready", reply: r.data });
    if (s.kind === "city" && remember) void rememberCity(deviceStore(), s.city);
  }, []);

  // Open on a city and show its halls at once, as Home does (last searched, Home's city, Toronto).
  useEffect(() => {
    let live = true;
    void openingCity(deviceStore()).then((city) => {
      if (!live) return;
      setStartCity(city);
      void run({ kind: "city", city }, false);
    });
    return () => {
      live = false;
      request.current?.abort();
    };
  }, [run]);

  const reply = load.kind === "ready" ? load.reply : null;
  return (
    <Screen>
      <View className="gap-1">
        <Text variant="caption">Halls</Text>
        <Text variant="h1">Find a place to play</Text>
      </View>
      {startCity !== null ? <SearchPanel key={startCity} initialCity={startCity} busy={load.kind === "loading"} onSearch={(s) => void run(s)} onProblem={setNotice} /> : null}
      {notice ? (
        <Text role="alert" className="text-destructive">
          {notice}
        </Text>
      ) : null}
      {load.kind === "loading" ? <Loading label="Finding halls" /> : null}
      {load.kind === "error" ? <Problem message={load.message} onRetry={search ? () => void run(search) : undefined} /> : null}
      {reply ? (
        <View className="gap-2">
          <Text variant="muted" role="status" aria-live="polite">
            {reply.results.length === 1 ? "1 hall found" : `${reply.results.length} halls found`}
          </Text>
          {reply.results.length === 0 ? (
            <Empty title={reply.mode === "city" ? `No halls listed in ${reply.city} yet` : `No halls listed within ${reply.radiusKm} km`}>
              <Text variant="muted">{reply.mode === "city" ? "Check the spelling, or tap Near me." : "Try a wider distance or search by city."}</Text>
            </Empty>
          ) : (
            <ListCard role="list" aria-label="Halls">
              {reply.results.map((h, i) => (
                <HallRow key={h.id} hall={h} last={i === reply.results.length - 1} />
              ))}
            </ListCard>
          )}
        </View>
      ) : null}
    </Screen>
  );
}
