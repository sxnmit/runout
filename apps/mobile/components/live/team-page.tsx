// DMS8 a team event's page on the phone (contract: apps/mobile/tests/dms8-contract.md, part C):
// the web's TeamPublic (apps/events/components/team-public.tsx, PR 80). What the event is (date,
// hall, team size, SL cap, fee, prizes), how to register (the form while sign-ups are open, the
// host's note otherwise, the cancelled notice), the teams in, those waiting on a deposit and the
// teams waiting for the host, by name only. It reads only the public copy and the public summary:
// no captain's contact is ever on this page.
import { teamSl, type PublicTeamEvent } from "@runout/domain/teams";
import { useState } from "react";
import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { isFull, joinBanner, sentBanner, waitingForHost } from "@/lib/team-signup";
import type { TeamSignupInfo, TeamSignupReply } from "@/lib/team-signup-server";
import { useTeamSignupInfo } from "@/lib/use-team-signup-info";
import { cn } from "@/lib/utils";
import { eventDate } from "./format";
import { Row, Section } from "./parts";
import { TeamJoinForm } from "./team-join-form";

type Sent = { reply: TeamSignupReply; team: string };
const PLACES = ["1st", "2nd", "3rd", "4th"];

function Chip({ strong, text }: { strong?: string; text: string }) {
  return (
    <View className="flex-row gap-1 rounded-control border border-border bg-card px-2.5 py-1">
      {strong ? <Text className="text-small font-semibold">{strong}</Text> : null}
      <Text className="text-small">{text}</Text>
    </View>
  );
}

/** How to register: the cancelled notice, the sent banner, the form, the open banner with its button, or the host's note. */
function HowToRegister({ id, page, info, refresh }: { id: string; page: PublicTeamEvent; info: TeamSignupInfo | null | undefined; refresh: () => Promise<void> }) {
  const [form, setForm] = useState(false);
  const [sent, setSent] = useState<Sent | null>(null);
  const banner = joinBanner(page, info);

  if (banner.kind === "cancelled") {
    return (
      <View className="gap-1 rounded-box border-2 border-status-danger bg-card px-4 py-3" role="status" accessibilityLiveRegion="polite">
        <Text variant="label" className="text-status-danger">
          Cancelled
        </Text>
        <Text className="font-semibold">This event was cancelled</Text>
        {page.cancelled?.reason ? <Text>{page.cancelled.reason}</Text> : null}
        <Text variant="muted">Sign-ups are closed. If you paid an entry fee, check with the host.</Text>
      </View>
    );
  }
  if (sent) {
    const s = sentBanner(page, sent);
    return (
      <View className="gap-1 rounded-box border-2 border-status-ok bg-card px-4 py-3" role="status" accessibilityLiveRegion="polite">
        <Text className="font-semibold">{s.label}</Text>
        <Text variant="muted">{s.text}</Text>
      </View>
    );
  }
  // Once opened, the form stays even if sign-ups close, so a captain keeps what they typed.
  if (form) {
    return (
      <TeamJoinForm
        id={id}
        page={page}
        closed={!info?.open}
        onCancel={() => setForm(false)}
        onClosed={() => void refresh()}
        onSent={(next) => {
          setSent(next);
          void refresh();
        }}
      />
    );
  }
  const open = banner.kind === "open";
  return (
    <View className={cn("gap-2 rounded-box border-2 bg-card px-4 py-3", open ? "border-primary" : "border-border")}>
      <Text variant="label" className={open ? "text-primary" : "text-muted-foreground"}>
        {banner.label}
      </Text>
      <Text>{banner.text}</Text>
      {banner.kind === "open" ? (
        <Button onPress={() => setForm(true)}>
          <Text>{banner.button}</Text>
        </Button>
      ) : null}
    </View>
  );
}

export function TeamPage({ id, page }: { id: string; page: PublicTeamEvent }) {
  const { info, refresh } = useTeamSignupInfo(id);
  const secured = page.teams.filter((t) => t.secured);
  const pending = page.teams.filter((t) => !t.secured);
  const left = Math.max(0, page.maxTeams - secured.length);
  const waiting = waitingForHost(info);
  const when = [page.date ? eventDate(page.date) : "", page.startTime, page.venue].filter(Boolean).join(" · ");
  const prizes = Array.isArray(page.prizes) ? page.prizes.filter((p) => typeof p === "number") : [];

  return (
    <View className="gap-5 py-4">
      <View className="gap-1">
        <Text variant="caption">{when || "Team tournament"}</Text>
        <Text variant="h1">{page.name}</Text>
        <Text className={cn("text-small font-semibold", isFull(page) ? "text-status-caution" : "text-status-ok")}>
          {left} of {page.maxTeams} spots left
        </Text>
      </View>

      <View className="flex-row flex-wrap gap-2">
        {page.format ? <Chip text={page.format} /> : null}
        <Chip strong={String(page.teamSize)} text="players per team" />
        <Chip strong={`Max ${page.slCap}`} text="combined SL" />
        <Chip strong={`$${page.teamFee}`} text="per team" />
      </View>

      {prizes.some((p) => p > 0) ? (
        <Card className="gap-0 py-2">
          {prizes.map((p, i) => (
            <CardContent key={i} className="flex-row items-baseline justify-between py-2">
              <Text className={cn(i === 0 && "font-semibold")}>{PLACES[i] ?? `${i + 1}th`} place</Text>
              <Text className={cn("font-semibold", i === 0 && "text-subhead text-primary")}>${p.toLocaleString()}</Text>
            </CardContent>
          ))}
        </Card>
      ) : null}

      <HowToRegister id={id} page={page} info={info} refresh={refresh} />

      <Section title={`Teams in (${secured.length})`}>
        {secured.length === 0 ? (
          <Text variant="muted">No teams confirmed yet. Be the first.</Text>
        ) : (
          secured.map((t, i) => (
            <View key={t.id} className={cn("gap-0.5 py-2", i < secured.length - 1 && "border-b border-border")}>
              <View className="flex-row items-baseline justify-between gap-3">
                <Text className="flex-1 font-semibold">
                  {i + 1}. {t.name}
                </Text>
                <Text variant="muted">SL {teamSl(t)}</Text>
              </View>
              <Text variant="caption">{t.players.map((p) => `${p.name} (${p.sl})`).join(", ")}</Text>
            </View>
          ))
        )}
      </Section>

      {pending.length > 0 ? (
        <Section title={`Waiting on a deposit (${pending.length})`}>
          {pending.map((t, i) => (
            <Row key={t.id} last={i === pending.length - 1}>
              <Text className="flex-1">{t.name}</Text>
              <Text variant="muted">SL {teamSl(t)}</Text>
            </Row>
          ))}
        </Section>
      ) : null}

      {waiting ? (
        <Section title={waiting.heading}>
          {waiting.names.map((name, i) => (
            <Row key={`${i}-${name}`} last={i === waiting.names.length - 1}>
              <Text className="flex-1">{name}</Text>
            </Row>
          ))}
        </Section>
      ) : null}
    </View>
  );
}
