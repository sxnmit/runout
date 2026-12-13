import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { AppState, FlatList, Pressable, StyleSheet, Text, TextInput, View, useColorScheme } from "react-native";
import { isNewer } from "@runout/domain/sync";
import { configFromEnv, fetchPublicEvent } from "./lib/public-event";
import { eventIdFrom, liveView, staleNotice, type Health, type LiveView, type Row } from "./lib/standings";
import { dark, light, type Theme } from "./lib/theme";

const POLL_MS = 5000;
const config = configFromEnv();

type Load = "loading" | "missing" | "deleted" | "error" | "ready";

export default function App() {
  const theme = useColorScheme() === "dark" ? dark : light;
  const [input, setInput] = useState("");
  const [id, setId] = useState<string | null>(null);

  return (
    <View style={[styles.screen, { backgroundColor: theme.ground }]}>
      <StatusBar style={theme === dark ? "light" : "dark"} />
      <Text style={[styles.logo, { color: theme.ink }]}>Runout</Text>
      <View style={styles.search}>
        <TextInput
          style={[styles.input, { borderColor: theme.line, backgroundColor: theme.card, color: theme.ink }]}
          placeholder="Event id or live link"
          placeholderTextColor={theme.muted}
          autoCapitalize="none"
          autoCorrect={false}
          value={input}
          onChangeText={setInput}
          onSubmitEditing={() => setId(eventIdFrom(input) || null)}
          returnKeyType="go"
        />
        <Pressable
          accessibilityRole="button"
          style={[styles.button, { backgroundColor: theme.accent }]}
          onPress={() => setId(eventIdFrom(input) || null)}
        >
          <Text style={[styles.buttonText, { color: theme.accentInk }]}>Open</Text>
        </Pressable>
      </View>
      {!config ? (
        <Text style={[styles.empty, { color: theme.muted }]}>Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY in apps/mobile/.env.</Text>
      ) : id ? (
        <Standings key={id} id={id} theme={theme} />
      ) : null}
    </View>
  );
}

function Standings({ id, theme }: { id: string; theme: Theme }) {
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
      // "unknown" on a cold start, before the app is fully up, so only a
      // state that means the app is out of sight skips.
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

  if (load !== "ready" || !view) {
    const message =
      load === "loading"
        ? "Loading"
        : load === "error"
          ? "Couldn't reach Runout. Trying again."
          : load === "deleted"
            ? "This event no longer exists. The host deleted it."
            : "This tournament hasn't been published yet. Check back in a moment.";
    return <Text style={[styles.empty, { color: theme.muted }]}>{message}</Text>;
  }

  const stale = staleNotice(health);

  if (view.kind === "team") {
    return <Text style={[styles.empty, { color: theme.muted }]}>{view.name} is a team event. Open its live link in a browser for now.</Text>;
  }

  return (
    <FlatList
      data={view.rows}
      keyExtractor={(row) => row.id}
      contentContainerStyle={styles.list}
      ListHeaderComponent={
        <View style={styles.head}>
          <Text style={[styles.eyebrow, { color: theme.muted }]}>
            {view.name}
            {view.date ? ` · ${view.date}` : ""}
          </Text>
          <Text style={[styles.title, { color: theme.ink }]}>{view.title}</Text>
          <Text style={[styles.stats, { color: theme.muted }]}>
            {view.status === "setup" ? `${view.entrants} signed up` : `${view.left} of ${view.entrants} left`}
          </Text>
          {view.notice && <Text style={[styles.stats, { color: theme.ink }]}>{view.notice}</Text>}
          {stale && <Text style={[styles.stale, { color: theme.muted }]}>{stale}</Text>}
          <Text style={[styles.label, { color: theme.muted }]}>{view.status === "setup" ? "Signed up" : "Standings"}</Text>
        </View>
      }
      renderItem={({ item }) => <StandingRow row={item} theme={theme} />}
      ItemSeparatorComponent={() => <View style={[styles.separator, { backgroundColor: theme.line }]} />}
    />
  );
}

function StandingRow({ row, theme }: { row: Row; theme: Theme }) {
  const out = row.lives === 0;
  return (
    <View style={styles.row}>
      <Text style={[styles.name, { color: out ? theme.muted : theme.ink }]}>{row.name}</Text>
      <View style={styles.right}>
        {row.note === "Winner" ? (
          <Text style={[styles.tag, { color: theme.ok }]}>Winner</Text>
        ) : (
          row.note && <Text style={[styles.note, { color: theme.muted }]}>{row.note}</Text>
        )}
        {!out && <Balls lives={row.lives} theme={theme} />}
      </View>
    </View>
  );
}

function Balls({ lives, theme }: { lives: number; theme: Theme }) {
  const label = `${lives} ${lives === 1 ? "life" : "lives"}`;
  // Same as the web: past six lives, one ball and a count.
  const shown = lives > 6 ? 1 : lives;
  return (
    <View style={styles.balls} accessible accessibilityLabel={label}>
      {Array.from({ length: shown }, (_, i) => (
        <View key={i} style={[styles.ball, { backgroundColor: theme.balls[i % theme.balls.length] }]} />
      ))}
      {lives > 6 && <Text style={[styles.note, { color: theme.ink }]}>×{lives}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, paddingTop: 64, paddingHorizontal: 16 },
  logo: { fontSize: 22, fontWeight: "700", letterSpacing: -0.5, marginBottom: 16 },
  search: { flexDirection: "row", gap: 8, marginBottom: 20 },
  input: { flex: 1, minHeight: 44, borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, fontSize: 15 },
  button: { minHeight: 44, borderRadius: 8, paddingHorizontal: 16, justifyContent: "center" },
  buttonText: { fontSize: 15, fontWeight: "600" },
  empty: { paddingVertical: 28, paddingHorizontal: 16, textAlign: "center", fontSize: 15 },
  list: { paddingBottom: 40 },
  head: { gap: 4, marginBottom: 12 },
  eyebrow: { fontSize: 13 },
  title: { fontSize: 30, fontWeight: "700", letterSpacing: -0.8 },
  stats: { fontSize: 15, marginBottom: 12 },
  stale: { fontSize: 13, marginTop: -8, marginBottom: 12 },
  label: { fontSize: 12, fontWeight: "700", letterSpacing: 0.8, textTransform: "uppercase" },
  row: { minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  separator: { height: StyleSheet.hairlineWidth },
  name: { fontSize: 15, fontWeight: "600", flexShrink: 1 },
  right: { flexDirection: "row", alignItems: "center", gap: 8 },
  note: { fontSize: 13 },
  tag: { fontSize: 11, fontWeight: "700", letterSpacing: 0.3, textTransform: "uppercase" },
  balls: { flexDirection: "row", alignItems: "center", gap: 5 },
  ball: { width: 12, height: 12, borderRadius: 6 },
});
