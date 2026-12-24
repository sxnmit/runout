// One event's live standings from its public copy, polled every 5 s (moved here from the
// first App.tsx, now drawn with the kit).
import { isNewer } from "@runout/domain/sync";
import { useEffect, useState } from "react";
import { AppState, View } from "react-native";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { configFromEnv, fetchPublicEvent } from "@/lib/public-event";
import { liveView, staleNotice, type Health, type LiveView, type Row } from "@/lib/standings";

const POLL_MS = 5000;
const config = configFromEnv();

type Load = "loading" | "missing" | "deleted" | "error" | "ready";

// Whole class names, so Tailwind finds them: the true pool ball colours, 1 to 8.
const BALL = ["bg-ball-1", "bg-ball-2", "bg-ball-3", "bg-ball-4", "bg-ball-5", "bg-ball-6", "bg-ball-7", "bg-ball-8"];

export function LiveStandings({ id }: { id: string }) {
  const [view, setView] = useState<LiveView | null>(null);
  const [load, setLoad] = useState<Load>("loading");
  const [health, setHealth] = useState<Health>({ lastGood: null, failures: 0, checkedAt: 0 });

  useEffect(() => {
    if (!config) return;
    let stopped = false;
    // At most one request at a time: on slow wifi a tick that finds one still
    // pending skips, instead of stacking requests that all land at once.
    let pending: AbortController | null = null;
    const pull = async () => {
      if (pending) return;
      // A phone in a pocket does not need to keep asking. iOS reports
      // "unknown" on a cold start, so only a state that means out of sight skips.
      if (AppState.currentState === "background" || AppState.currentState === "inactive") return;
      const request = new AbortController();
      pending = request;
      const result = await fetchPublicEvent(id, config, { signal: request.signal });
      pending = null;
      if (stopped) return;
      const now = Date.now();
      const next = result.status === "found" ? liveView(result.state) : null;
      if (next) {
        setView((current) => (isNewer(next, current) ? next : current));
        setLoad("ready");
        setHealth({ lastGood: now, failures: 0, checkedAt: now });
        return;
      }
      // The host deleted it: the standings shown so far are gone too.
      if (result.status === "deleted") {
        setView(null);
        setLoad("deleted");
        return;
      }
      // Keep showing the last good copy through a dropped request.
      setLoad((current) => (current === "ready" ? current : result.status === "error" ? "error" : "missing"));
      setHealth((h) => ({ ...h, failures: h.failures + 1, checkedAt: now }));
    };
    pull();
    const timer = setInterval(pull, POLL_MS);
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") pull();
    });
    return () => {
      stopped = true;
      pending?.abort();
      clearInterval(timer);
      sub.remove();
    };
  }, [id]);

  if (!config) return <Notice text="Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY in apps/mobile/.env." />;

  if (load !== "ready" || !view) {
    return (
      <Notice
        text={
          load === "loading"
            ? "Loading the event"
            : load === "error"
              ? "Couldn't reach Runout. Trying again."
              : load === "deleted"
                ? "This event no longer exists. The host deleted it."
                : "This tournament hasn't been published yet. Check back in a moment."
        }
      />
    );
  }

  if (view.kind === "team") return <Notice text={`${view.name} is a team event. Open its live link in a browser for now.`} />;

  const stale = staleNotice(health);
  return (
    <View className="gap-6">
      <View className="gap-1">
        <Text variant="caption">
          {view.name}
          {view.date ? ` · ${view.date}` : ""}
        </Text>
        <Text variant="h1">{view.title}</Text>
        <Text variant="muted">{view.status === "setup" ? `${view.entrants} signed up` : `${view.left} of ${view.entrants} left`}</Text>
        {view.notice && <Text>{view.notice}</Text>}
        {stale && <Text className="text-status-caution text-small">{stale}</Text>}
      </View>
      <Card>
        <CardHeader>
          <Text variant="h2">{view.status === "setup" ? "Signed up" : "Standings"}</Text>
        </CardHeader>
        <CardContent>
          {view.rows.map((row, i) => (
            <StandingRow key={row.id} row={row} last={i === view.rows.length - 1} />
          ))}
        </CardContent>
      </Card>
    </View>
  );
}

function Notice({ text }: { text: string }) {
  return <Text className="py-6 text-center text-muted-foreground">{text}</Text>;
}

function StandingRow({ row, last }: { row: Row; last: boolean }) {
  const out = row.lives === 0;
  return (
    <View className={`min-h-11 flex-row items-center justify-between gap-3 py-2 ${last ? "" : "border-b border-border"}`}>
      <Text className={`shrink font-semibold ${out ? "text-muted-foreground" : ""}`}>{row.name}</Text>
      <View className="flex-row items-center gap-2">
        {row.note === "Winner" ? (
          <Text className="font-semibold text-status-ok text-small">Winner</Text>
        ) : (
          row.note && <Text variant="muted">{row.note}</Text>
        )}
        {!out && <Lives lives={row.lives} />}
      </View>
    </View>
  );
}

function Lives({ lives }: { lives: number }) {
  // The number beside the balls, so nobody counts dots (design audit D20).
  const shown = Math.min(lives, 6);
  return (
    <View className="flex-row items-center gap-1" accessible accessibilityLabel={`${lives} ${lives === 1 ? "life" : "lives"}`}>
      {Array.from({ length: lives > 6 ? 1 : shown }, (_, i) => (
        <View key={i} className={`h-3 w-3 rounded-full border border-ball-ring ${BALL[i % BALL.length]}`} />
      ))}
      <Text className="text-small">{lives}</Text>
    </View>
  );
}
