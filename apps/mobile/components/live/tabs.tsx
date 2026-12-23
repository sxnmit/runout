// The four live tabs: Draw, Standings, Tables and Payouts. Each reads the public copy through
// the pure shapers in ./model, so what they show matches the web live view (/live/<id>).
import type { PublicTournament } from "@runout/domain/engine";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { clockTime } from "./format";
import { drawRounds, fieldLine, namesList, payouts, standingRows, tables, type DrawRound } from "./model";
import { Empty, Lives, Row, Section } from "./parts";

// ---------------------------------------------------------------- Draw

/**
 * Every round's draw, newest open. A 64-player round is 32 short rows, two names each, so it
 * reads on a phone without the web's card animation; older rounds stay folded until tapped.
 */
export function DrawTab({ t }: { t: PublicTournament }) {
  const rounds = drawRounds(t);
  const [open, setOpen] = useState<number | null>(null);
  if (rounds.length === 0) {
    return <Empty text={t.cancelled ? "No draw was made. This event was cancelled." : "The round 1 draw is made when play starts."} />;
  }
  const shown = open ?? rounds[0].round;
  return (
    <View className="gap-3">
      {rounds.map((r) => (
        <DrawCard key={r.round} round={r} open={r.round === shown} onToggle={() => setOpen(r.round === shown ? -1 : r.round)} />
      ))}
    </View>
  );
}

function DrawCard({ round, open, onToggle }: { round: DrawRound; open: boolean; onToggle: () => void }) {
  return (
    <Card>
      <Pressable onPress={onToggle} accessibilityRole="button" accessibilityState={{ expanded: open }} className="min-h-11 justify-center">
        <CardHeader className="flex-row items-center justify-between">
          <Text variant="h3">{round.title}</Text>
          <Text variant="muted">
            {clockTime(round.at)} · {open ? "Hide" : "Show"}
          </Text>
        </CardHeader>
      </Pressable>
      {open && (
        <CardContent className="gap-2">
          {round.slots.map((slot, i) => (
            <Row key={slot.label} last={i === round.slots.length - 1}>
              <Text variant="muted" className="w-20">
                {slot.label}
              </Text>
              <Text className="flex-1 text-right font-semibold" numberOfLines={2}>
                {slot.names.join(" vs ")}
              </Text>
            </Row>
          ))}
          <Text variant="caption">{round.rule}</Text>
        </CardContent>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- Standings

export function StandingsTab({ t }: { t: PublicTournament }) {
  const rows = standingRows(t);
  if (rows.length === 0) return <Empty text={t.status === "setup" ? "Standings start once the director makes the draw." : "Nobody has signed up yet."} />;
  return (
    <Section title={`${t.status === "setup" ? "Signed up" : "Standings"} · ${fieldLine(t)}`}>
      {rows.map((row, i) => {
        const out = row.lives === 0;
        return (
          <Row key={row.id} last={i === rows.length - 1}>
            <View className="shrink flex-row items-center gap-3">
              {row.place && <Text variant="muted" className="w-9">{row.place}</Text>}
              <Text className={cn("shrink font-semibold", out && "text-muted-foreground")}>{row.name}</Text>
            </View>
            <View className="flex-row items-center gap-2">
              {row.note === "Winner" || row.note === "Split" ? (
                <Text className="font-semibold text-status-ok text-small">{row.note}</Text>
              ) : (
                row.note && <Text variant="muted">{row.note}</Text>
              )}
              {!out && <Lives lives={row.lives} />}
            </View>
          </Row>
        );
      })}
    </Section>
  );
}

// ---------------------------------------------------------------- Tables

export function TablesTab({ t }: { t: PublicTournament }) {
  const v = tables(t);
  if (!v.live) return <Empty text={v.idle ?? "Nobody is on a table."} />;
  return (
    <View className="gap-4">
      {v.playing.length === 0 && <Empty text="No match is on a table right now." />}
      {v.playing.map((m) => (
        <Card key={m.id} accessibilityLabel={`Table ${m.table}`}>
          <CardHeader>
            <Text variant="label" className="text-muted-foreground">
              Table {m.table}
            </Text>
          </CardHeader>
          <CardContent>
            {m.sides.map((s, i) => (
              <Row key={s.id} last={i === 1}>
                <Text className="shrink font-semibold">{s.name}</Text>
                <View className="flex-row items-center gap-2">
                  {s.lives === 1 && <Text className="font-semibold text-status-caution text-small">Last life</Text>}
                  <Lives lives={s.lives} />
                </View>
              </Row>
            ))}
          </CardContent>
        </Card>
      ))}
      <Section title="Up next">
        {v.next.length === 0 ? (
          <Text variant="muted" className="py-2">
            Everyone in round {v.round} has been called. Round {v.round + 1} is drawn when these matches finish.
          </Text>
        ) : (
          v.next.map((m, i) => (
            <Row key={m.id} last={i === v.next.length - 1}>
              <Text className="shrink">
                <Text className="font-semibold">{m.sides[0].name}</Text> vs <Text className="font-semibold">{m.sides[1].name}</Text>
              </Text>
              <Text variant="muted">{i + 1}</Text>
            </Row>
          ))
        )}
        {v.bye && <Text variant="muted" className="pt-2">Bye this round: {v.bye}</Text>}
      </Section>
      {v.played.length > 0 && (
        <Section title="Played this round">
          {v.played.map((m, i) => (
            <Row key={m.id} last={i === v.played.length - 1}>
              <Text className="shrink">
                <Text className="font-semibold">{m.winner}</Text> beat {m.loser}
              </Text>
            </Row>
          ))}
        </Section>
      )}
    </View>
  );
}

// ---------------------------------------------------------------- Payouts

export function PayoutsTab({ t, price }: { t: PublicTournament; price: { cents: number; member: boolean; venueName: string | null } | null }) {
  const p = payouts(t, price);
  const lines: [string, string][] = [
    ["Entry", p.entry],
    ["Players", String(p.entrants)],
    ["Pot", p.pot],
  ];
  return (
    <View className="gap-4">
      <Section title="The pot">
        {lines.map(([label, value], i) => (
          <Row key={label} last={i === lines.length - 1 && !p.member}>
            <Text variant="muted">{label}</Text>
            <Text className="font-semibold">{value}</Text>
          </Row>
        ))}
        {p.member && (
          <Row last>
            <Text variant="muted">Your entry</Text>
            <Text className="shrink text-right font-semibold text-status-ok">{p.member}</Text>
          </Row>
        )}
      </Section>
      {p.result && (
        <Section title={p.result.kind === "split" ? "Prize split" : "Paid places"}>
          {p.result.kind === "split" ? (
            <Text className="py-2">{namesList(p.result.names)} split the prize.</Text>
          ) : (
            <>
              <Row last={!p.result.runnerUp}>
                <Text variant="muted">1st</Text>
                <Text className="font-semibold">{p.result.winner}</Text>
              </Row>
              {p.result.runnerUp && (
                <Row last>
                  <Text variant="muted">2nd</Text>
                  <Text className="font-semibold">{p.result.runnerUp}</Text>
                </Row>
              )}
            </>
          )}
        </Section>
      )}
      <Text variant="muted">{p.note}</Text>
    </View>
  );
}
