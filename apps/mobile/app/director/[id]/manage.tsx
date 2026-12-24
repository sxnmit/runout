// DMS6 manage screen: the web's "This event" section (cancel and reopen, end early, remove from
// this phone, delete for everyone), each behind the web's question, and the Results section
// (games list, standings, summary) handed to the share sheet. Every word, check and step comes
// from components/director/manage/manage-view.ts and export/export-view.ts; the delete goes
// through lib/director/delete.ts. The copy changes only through the open event's apply, so a
// cancel, reopen or end early saves like any other change (offline too) and Undo takes it back.
// Opened from the shell's "This event" button, or with ?ask=end from the left-running banner.
// Contract: apps/mobile/tests/dms6-contract.md.
import type { Tournament } from "@runout/domain/engine";
import { Link, router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Share2 } from "lucide-react-native";
import { View } from "react-native";
import { useOpenDirectorEvent } from "@/components/director/event-context";
import { exportFile, exportView, loadFargoIds, needsFargoIds, SHARE_FAILED, shareExport, type FargoIds } from "@/components/director/export/export-view";
import { shareSheet } from "@/components/director/export/share-sheet";
import { ActionRow } from "@/components/director/manage/action-row";
import { sayOnList } from "@/components/director/manage/left-line";
import {
  MENU_LABEL,
  cancelQuestion,
  cancelStep,
  deleteQuestion,
  endPreview,
  endQuestion,
  endStep,
  manageMenu,
  removeHere,
  removeQuestion,
  reopenStep,
  startQuestion,
  type MenuItem,
  type Question,
} from "@/components/director/manage/manage-view";
import { ListCard, Overline } from "@/components/pool/bits";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { deleteEverywhere } from "@/lib/director/delete";
import { cn } from "@/lib/utils";
import { deleteRpc, director, readSignups } from "@/lib/director/device";

export default function ManageScreen() {
  const event = useOpenDirectorEvent<Tournament>();
  const { id = "", ask } = useLocalSearchParams<{ id: string; ask?: string }>();
  const saved = event.saved;
  const t = saved?.t;
  const [question, setQuestion] = useState<Question>(() => (t ? startQuestion(t, ask) : "menu"));
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  if (!saved || !t) return null;

  const open = (q: Question) => {
    setReason("");
    setTyped("");
    setProblem(null);
    setQuestion(q);
  };
  const keep = () => open("menu");

  /** A change to the event through apply: back to the menu when it went through, the refusal when not. */
  const change = async (step: (x: Tournament) => Tournament) => {
    if (busy) return;
    setBusy(true);
    const done = await event.apply(step);
    setBusy(false);
    if (!done.ok) return setProblem(done.message.endsWith(".") ? done.message : `${done.message}.`);
    open("menu");
  };

  /** Off this phone: back to "Events I run on this phone" with the line. */
  const leave = (line: string) => {
    sayOnList(line);
    router.replace("/director");
  };

  const remove = async () => {
    if (busy) return;
    setBusy(true);
    leave(await removeHere({ store: director().store }, id));
  };

  const deleteIt = async () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const { store, sync } = director();
    const result = await deleteEverywhere({ store, sync, rpc: deleteRpc() }, id);
    if (result.ok) return leave(result.message);
    setBusy(false);
    setProblem(result.message);
  };

  const shown = question === "end" && !endPreview(t) ? "menu" : question;

  return (
    <Screen className="pt-4">
      {shown === "menu" ? (
        <>
          <Menu items={manageMenu(t)} onOpen={open} onReopen={() => void change(reopenStep())} busy={busy} />
          {problem ? <Alert text={problem} /> : null}
          <Results t={t} directorKey={saved.key} />
        </>
      ) : null}

      {shown === "cancel" ? <CancelCard t={t} reason={reason} setReason={setReason} busy={busy} problem={problem} onConfirm={() => void change(cancelStep(reason))} onKeep={keep} /> : null}

      {shown === "end" ? <EndCard t={t} reason={reason} setReason={setReason} busy={busy} problem={problem} onConfirm={() => void change(endStep(reason))} onKeep={keep} /> : null}

      {shown === "remove" ? <RemoveCard saved={saved} id={id} busy={busy} onConfirm={() => void remove()} onKeep={keep} /> : null}

      {shown === "delete" ? (
        <DeleteCard saved={saved} typed={typed} setTyped={setTyped} busy={busy} problem={problem} onConfirm={() => void deleteIt()} onKeep={keep} />
      ) : null}
    </Screen>
  );
}

function Alert({ text }: { text: string }) {
  return (
    <Text role="alert" className="text-small font-semibold text-status-caution">
      {text}
    </Text>
  );
}

function Warning({ text }: { text: string }) {
  return <Text className="text-small font-semibold text-status-caution">{text}</Text>;
}

function Menu({ items, onOpen, onReopen, busy }: { items: MenuItem[]; onOpen: (q: Question) => void; onReopen: () => void; busy: boolean }) {
  return (
    <View className="gap-2" aria-label={MENU_LABEL}>
      <Overline>{MENU_LABEL}</Overline>
      {/* One list card, a row each with what it does under it. Delete is last, in danger text;
          it fills red only inside its confirm card below. */}
      <ListCard>
        {items.map((item, i) => {
          const last = i === items.length - 1;
          if (item.href) {
            return (
              <Link key={item.id} href={item.href as never} asChild>
                <ActionRow label={item.label} detail={item.detail} last={last} role="link" />
              </Link>
            );
          }
          const press = () => (item.id === "reopen" ? onReopen() : onOpen(item.id as Question));
          return (
            <ActionRow
              key={item.id}
              label={item.label}
              detail={item.detail}
              danger={item.danger}
              last={last}
              disabled={busy && item.id === "reopen"}
              onPress={press}
            />
          );
        })}
      </ListCard>
    </View>
  );
}

function ReasonField({ label, value, onChange, placeholder, max, id }: { label: string; value: string; onChange: (s: string) => void; placeholder: string; max: number; id: string }) {
  return (
    <View className="gap-1.5">
      <Text variant="label" nativeID={id}>
        {label}
      </Text>
      <Input value={value} onChangeText={onChange} maxLength={max} placeholder={placeholder} autoComplete="off" aria-labelledby={id} />
    </View>
  );
}

type Answer = { busy: boolean; problem?: string | null; onConfirm: () => void; onKeep: () => void };

function CancelCard({ t, reason, setReason, busy, problem, onConfirm, onKeep }: Answer & { t: Tournament; reason: string; setReason: (s: string) => void }) {
  const q = cancelQuestion(t);
  return (
    <Card aria-label="Cancel the event">
      <CardHeader>
        <CardTitle>{q.heading}</CardTitle>
        <CardDescription>{q.text}</CardDescription>
      </CardHeader>
      <CardContent className="gap-4">
        <ReasonField id="cancel-reason" label={q.reasonLabel} value={reason} onChange={setReason} placeholder={q.reasonPlaceholder} max={q.reasonMax} />
        {problem ? <Alert text={problem} /> : null}
        <View className="flex-row flex-wrap gap-2">
          <Button variant="destructive" disabled={busy} onPress={onConfirm}>
            <Text>{q.confirm}</Text>
          </Button>
          <Button variant="outline" onPress={onKeep}>
            <Text>{q.keep}</Text>
          </Button>
        </View>
      </CardContent>
    </Card>
  );
}

function EndCard({ t, reason, setReason, busy, problem, onConfirm, onKeep }: Answer & { t: Tournament; reason: string; setReason: (s: string) => void }) {
  const preview = endPreview(t);
  if (!preview) return null;
  const q = endQuestion(t, preview);
  const cancel = cancelQuestion(t);
  return (
    <Card aria-label="End the tournament early">
      <CardHeader>
        <CardTitle>{q.heading}</CardTitle>
        <CardDescription>{q.shareLine}</CardDescription>
      </CardHeader>
      <CardContent className="gap-4">
        <View className="flex-row items-baseline justify-between gap-3">
          <Text variant="label">{q.eachLabel}</Text>
          <Text variant="h1">{q.each}</Text>
        </View>
        <Text variant="muted">{q.splitLine}</Text>
        <ReasonField id="end-reason" label={q.reasonLabel} value={reason} onChange={setReason} placeholder={cancel.reasonPlaceholder} max={cancel.reasonMax} />
        {problem ? <Alert text={problem} /> : null}
        <View className="flex-row flex-wrap gap-2">
          <Button disabled={busy} onPress={onConfirm}>
            <Text>{q.confirm}</Text>
          </Button>
          <Button variant="outline" onPress={onKeep}>
            <Text>{q.keep}</Text>
          </Button>
        </View>
        <Text variant="caption">{q.undoNote}</Text>
      </CardContent>
    </Card>
  );
}

function RemoveCard({ saved, id, busy, onConfirm, onKeep }: Answer & { saved: Parameters<typeof removeQuestion>[0]; id: string }) {
  const q = removeQuestion(saved);
  return (
    <Card aria-label="Remove from this phone">
      <CardHeader>
        <CardTitle>{q.heading}</CardTitle>
      </CardHeader>
      <CardContent className="gap-4">
        {q.lines.map((line) => (
          <Text key={line} variant="muted">
            {line}
          </Text>
        ))}
        {q.warnings.map((line) => (
          <Warning key={line} text={line} />
        ))}
        {q.offerLink ? (
          // DMS2's share screen has the director link to copy or share.
          <Link href={`/director/${encodeURIComponent(id)}/share` as never} asChild>
            <Button variant="outline" className="self-start">
              <Text>Share or copy the director link</Text>
            </Button>
          </Link>
        ) : null}
        <View className="flex-row flex-wrap gap-2">
          <Button variant="destructive" disabled={busy} onPress={onConfirm}>
            <Text>{q.confirm}</Text>
          </Button>
          <Button variant="outline" disabled={busy} onPress={onKeep}>
            <Text>{q.keep}</Text>
          </Button>
        </View>
      </CardContent>
    </Card>
  );
}

function DeleteCard({
  saved,
  typed,
  setTyped,
  busy,
  problem,
  onConfirm,
  onKeep,
}: Answer & { saved: Parameters<typeof deleteQuestion>[0]; typed: string; setTyped: (s: string) => void }) {
  const q = deleteQuestion(saved, typed);
  return (
    <Card aria-label="Delete the event">
      <CardHeader>
        <CardTitle>{q.heading}</CardTitle>
        <CardDescription>{q.text}</CardDescription>
      </CardHeader>
      <CardContent className="gap-4">
        {q.warnings.map((line) => (
          <Warning key={line} text={line} />
        ))}
        {q.notes.map((line) => (
          <Text key={line} variant="muted">
            {line}
          </Text>
        ))}
        <View className="gap-1.5">
          <Text variant="label" nativeID="delete-confirm">
            {q.confirmLabel}
          </Text>
          <Input value={typed} onChangeText={setTyped} autoComplete="off" autoCapitalize="none" autoCorrect={false} spellCheck={false} aria-labelledby="delete-confirm" />
        </View>
        {problem ? <Alert text={problem} /> : null}
        <View className="flex-row flex-wrap gap-2">
          {/* Raised with muted text until the name matches, never a dimmed red. */}
          <Button
            variant={q.ready ? "destructive" : "secondary"}
            disabled={!q.ready || busy}
            className={cn(!q.ready && "opacity-100")}
            onPress={onConfirm}
          >
            <Text className={cn(!q.ready && "text-muted-foreground")}>{busy ? q.busyButton : q.button}</Text>
          </Button>
          <Button variant="outline" disabled={busy} onPress={onKeep}>
            <Text>{q.keep}</Text>
          </Button>
        </View>
      </CardContent>
    </Card>
  );
}

/** The web's ResultsPanel: the files and the summary, made here from this phone's copy, to the share sheet. */
function Results({ t, directorKey }: { t: Tournament; directorKey: string }) {
  // The event as the screen opened, so a later change (a tap on another device) doesn't read again.
  const [opened] = useState(t);
  const need = needsFargoIds(opened);
  const [fargo, setFargo] = useState<FargoIds>(() => ({ status: need ? "loading" : "none", ids: new Map() }));
  const [said, setSaid] = useState<string | null>(null);

  // Read once when the screen opens. The games list waits for it, so a file never leaves out an
  // ID only because the list was still on its way.
  useEffect(() => {
    if (!need) return;
    let live = true;
    void loadFargoIds(readSignups, opened, directorKey).then((got) => {
      if (live) setFargo(got);
    });
    return () => {
      live = false;
    };
  }, [opened, directorKey, need]);

  const view = exportView(t, fargo);
  if (!view) return null;

  const share = async (what: Parameters<typeof shareExport>[1]) => setSaid(await shareExport(shareSheet, what));

  return (
    <View className="gap-2" aria-label={view.title}>
      <Overline>{view.title}</Overline>
      <ListCard>
        <ActionRow
          label={view.gamesButton}
          detail={view.playedLine}
          trail={Share2}
          disabled={!view.gamesReady}
          onPress={() => void share(exportFile(t, "games", fargo.ids))}
        />
        <ActionRow label={view.standingsButton} trail={Share2} onPress={() => void share(exportFile(t, "standings", fargo.ids))} />
        <ActionRow label={view.summaryButton} detail={view.summary} trail={Share2} last onPress={() => void share({ summary: view.summary })} />
      </ListCard>
      <Text className="text-small text-muted-foreground">{view.note}</Text>
      {said === SHARE_FAILED ? <Alert text={said} /> : said ? (
        <Text role="status" aria-live="polite" className="text-small">
          {said}
        </Text>
      ) : null}
    </View>
  );
}
