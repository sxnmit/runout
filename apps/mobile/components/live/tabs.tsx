// The four live tabs: Draw, Standings, Tables and Payouts. Each reads the public copy through
// the pure shapers in ./model, so what they show matches the web live view (/live/<id>).
import type { PublicTournament } from "@runout/domain/engine";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { Block, ListCard, ListRow, Num, Overline } from "@/components/pool/bits";
import { PlayerLine, QueueRow, ReceiptLine, ResultRow, StandingLine, TableTile } from "@/components/scoreboard";
import { Badge } from "@/components/ui/badge";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { clockTime } from "./format";
import { drawRounds, fieldLine, namesList, payouts, standingRows, tables, type DrawRound } from "./model";
import { Empty } from "./parts";

// ---------------------------------------------------------------- Draw

/**
 * Every round's draw, newest open. A 64-player round is 32 short rows, two names each, so it
 * reads on a phone without the web's card animation; older rounds stay folded until tapped.
 */
export function DrawTab({ t }: { t: PublicTournament }) {
  const rounds = drawRounds(t);
  const [open, setOpen] = useState<number | null>(null);
  if (rounds.length === 0) {
    return t.cancelled ? (
      <Empty text="No draw was made" hint="This event was cancelled." />
    ) : (
      <Empty text="No draw yet" hint="The round 1 draw is made when play starts." />
    );
  }
  const shown = open ?? rounds[0].round;
  return (
    <View className="gap-3">
      {rounds.map((r, i) => (
        <DrawCard key={r.round} round={r} current={i === 0} open={r.round === shown} onToggle={() => setOpen(r.round === shown ? -1 : r.round)} />
      ))}
    </View>
  );
}

function DrawCard({ round, current, open, onToggle }: { round: DrawRound; current: boolean; open: boolean; onToggle: () => void }) {
  return (
    <View className="overflow-hidden rounded-box border border-border bg-card">
      <Pressable
        onPress={onToggle}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        className="min-h-12 flex-row items-center justify-between gap-3 px-4 py-3 active:bg-raised"
      >
        <View className="shrink gap-0.5">
          <Overline className={current ? "text-primary" : undefined}>{current ? "Current round" : "Earlier round"}</Overline>
          <Text className="text-subhead font-semibold">{round.title}</Text>
        </View>
        <Text variant="muted" style={{ fontVariant: ["tabular-nums"] }}>
          {clockTime(round.at)} · {open ? "Hide" : "Show"}
        </Text>
      </Pressable>
      {open && (
        <View className="border-t border-border">
          {round.slots.map((slot, i) => (
            <View key={slot.label} className={cn("flex-row items-center gap-3 px-4 py-2", i < round.slots.length - 1 && "border-b border-border")}>
              <Text className="w-20 text-caption font-bold uppercase tracking-wider text-muted-foreground">{slot.label}</Text>
              <View className="shrink flex-1">
                {slot.names.map((n) => (
                  <Text key={n} className="text-body font-semibold" numberOfLines={1}>
                    {n}
                  </Text>
                ))}
              </View>
            </View>
          ))}
          <Text variant="caption" className="px-4 py-3">
            {round.rule}
          </Text>
        </View>
      )}
    </View>
  );
}

// ---------------------------------------------------------------- Standings

/** "1st" to 1, "2nd" to 2, "3rd" to 3, anything else to null: which ranks get the podium colours. */
const podium = (place: string | null) => (place === "1st" ? 1 : place === "2nd" ? 2 : place === "3rd" ? 3 : null);

export function StandingsTab({ t }: { t: PublicTournament }) {
  const rows = standingRows(t);
  if (rows.length === 0) {
    return t.status === "setup" ? (
      <Empty text="No standings yet" hint="Standings start once the director makes the draw." />
    ) : (
      <Empty text="Nobody has signed up yet" hint="Names show here as players sign up." />
    );
  }
  return (
    <Block title={t.status === "setup" ? "Signed up" : "Standings"} aside={fieldLine(t)}>
      <ListCard>
        {rows.map((row, i) => (
          <StandingLine
            key={row.id}
            rank={row.rank}
            top={podium(row.place)}
            name={row.name}
            lives={row.lives}
            last={i === rows.length - 1}
            note={
              row.note === "Winner" || row.note === "Split" ? (
                <Badge variant="live"><Text>{row.note}</Text></Badge>
              ) : row.note ? (
                <Text variant="muted">{row.note}</Text>
              ) : null
            }
          />
        ))}
      </ListCard>
    </Block>
  );
}

// ---------------------------------------------------------------- Tables

export function TablesTab({ t }: { t: PublicTournament }) {
  const v = tables(t);
  if (!v.live) return <Empty text={v.idle ?? "Nobody is on a table."} />;
  return (
    <View className="gap-6">
      <Block title={`On the tables · Round ${v.round}`} aside={v.playing.length > 0 ? `${v.playing.length} playing` : null}>
        {v.playing.length === 0 ? (
          <ListCard>
            <ListRow last dense>
              <Text variant="muted">No match is on a table right now.</Text>
            </ListRow>
          </ListCard>
        ) : (
          <ListCard>
            {v.playing.map((m, i) => (
              <View
                key={m.id}
                accessibilityLabel={`Table ${m.table}`}
                className={cn("flex-row gap-3 px-3 py-3", i < v.playing.length - 1 && "border-b border-border")}
              >
                <TableTile table={m.table} />
                <View className="shrink flex-1 justify-center">
                  {m.sides.map((s) => (
                    <PlayerLine
                      key={s.id}
                      name={s.name}
                      lives={s.lives}
                      note={s.lives === 1 ? <Text className="text-caption font-bold uppercase tracking-wider text-status-caution">Last life</Text> : null}
                    />
                  ))}
                </View>
              </View>
            ))}
          </ListCard>
        )}
      </Block>
      <Block title="Up next">
        <ListCard>
          {v.next.length === 0 ? (
            <ListRow last={!v.bye} dense>
              <Text variant="muted" className="shrink">
                Everyone in round {v.round} has been called. Round {v.round + 1} is drawn when these matches finish.
              </Text>
            </ListRow>
          ) : (
            v.next.map((m, i) => <QueueRow key={m.id} place={i + 1} a={m.sides[0].name} b={m.sides[1].name} last={i === v.next.length - 1 && !v.bye} />)
          )}
          {v.bye && (
            <ListRow last dense>
              <Badge variant="muted"><Text>Bye</Text></Badge>
              <Text className="shrink font-semibold">{v.bye}</Text>
            </ListRow>
          )}
        </ListCard>
      </Block>
      {v.played.length > 0 && (
        <Block title="Played this round" aside={`${v.played.length} done`}>
          <ListCard>
            {v.played.map((m, i) => (
              <ResultRow key={m.id} winner={m.winner} loser={m.loser} last={i === v.played.length - 1} />
            ))}
          </ListCard>
        </Block>
      )}
    </View>
  );
}

// ---------------------------------------------------------------- Payouts

export function PayoutsTab({ t, price }: { t: PublicTournament; price: { cents: number; member: boolean; venueName: string | null } | null }) {
  const p = payouts(t, price);
  const placed = p.result?.kind === "placed" ? p.result : null;
  // The money leads (v1 look, "Money"). The public copy carries who placed but not the host's
  // house share or split, so the big number is the pot from today's list at today's entry, said
  // as expected until play is over, and each place shows its player or that it's still open.
  const pending = t.cancelled ? "No prize" : "Still being played for";
  return (
    <View className="gap-6">
      <View className="gap-4 rounded-box bg-card px-4 py-5">
        <View className="gap-1" accessible aria-label={`${p.potLabel}: ${p.pot}. ${p.potBasis}`}>
          <Overline>{p.potLabel}</Overline>
          <Num className={cn("text-display tracking-tight", t.cancelled ? "text-muted-foreground" : "text-primary")}>{p.pot}</Num>
          <Text variant="muted">{p.potBasis}</Text>
        </View>
        <View className="h-px bg-border" />
        {p.result?.kind === "split" ? (
          <View className="gap-1">
            <Num className="text-title tracking-tight text-foreground">Split</Num>
            <Text className="text-body font-semibold">{namesList(p.result.names)} split the prize.</Text>
          </View>
        ) : (
          <View className="gap-3">
            <View className="flex-row items-baseline gap-4" accessible aria-label={`1st: ${placed?.winner ?? pending}`}>
              <Num className="w-14 text-title tracking-tight text-primary">1st</Num>
              <Text className={cn("shrink flex-1 text-subhead font-semibold", !placed && "text-muted-foreground")} numberOfLines={2}>
                {placed?.winner ?? pending}
              </Text>
            </View>
            <View className="flex-row items-baseline gap-4" accessible aria-label={`2nd: ${placed?.runnerUp ?? pending}`}>
              <Num className="w-14 text-subhead tracking-tight text-foreground">2nd</Num>
              <Text className={cn("shrink flex-1 text-body font-semibold", !placed?.runnerUp && "text-muted-foreground")} numberOfLines={2}>
                {placed?.runnerUp ?? pending}
              </Text>
            </View>
          </View>
        )}
      </View>
      <Block title="How it adds up">
        <ListCard>
          <ReceiptLine label="Entry" amount={p.entry} last={false} />
          <ReceiptLine label="Players" amount={String(p.entrants)} last={false} />
          <ReceiptLine label="Pot" amount={p.pot} tone="strong" last={!p.member} />
          {p.member && <ReceiptLine label="Your entry" amount={p.member} tone="ok" last />}
        </ListCard>
      </Block>
      <Text variant="muted">{p.note}</Text>
    </View>
  );
}
