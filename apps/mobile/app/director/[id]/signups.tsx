// The Sign-ups tab (DMS3, contract apps/mobile/tests/dms3-contract.md): open or close sign-ups, the
// spots, and the list in four sections (Confirmed, Waiting list, Cancelled by the player, Removed),
// with each row's actions in a bottom sheet. The list (with players' phones and emails) is read
// with the director key and kept in memory only, by lib/director/use-signups.ts. Add to event and
// Remove from players change the event through DMS1's apply, so they save offline too.
import type { Tournament } from "@runout/domain/engine";
import { addRegistrations } from "@runout/domain/signup";
import { useState } from "react";
import { View } from "react-native";
import { useOpenDirectorEvent } from "@/components/director/event-context";
import { SignupActions } from "@/components/director/signups/actions";
import { SignupRow } from "@/components/director/signups/row";
import { SignupSettingsCard } from "@/components/director/signups/settings";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { LOADING, type ChangeResult, type SignupRow as Row } from "@/lib/director/signups";
import type { DirectorEvent } from "@/lib/director/use-director-event";
import { useSignups } from "@/lib/director/use-signups";

function Section({ title, rows, empty, note, onOpen }: { title: string; rows: Row[]; empty?: string; note?: string; onOpen: (id: string) => void }) {
  if (rows.length === 0 && !empty) return null;
  return (
    <View className="gap-1">
      <Text variant="h2">
        {title} ({rows.length})
      </Text>
      {note ? <Text variant="muted">{note}</Text> : null}
      {rows.length === 0 ? (
        <Text variant="muted">{empty}</Text>
      ) : (
        <View>
          {rows.map((row) => (
            <SignupRow key={row.registration.id} row={row} onOpen={onOpen} />
          ))}
        </View>
      )}
    </View>
  );
}

export default function SignupsTab() {
  const event: DirectorEvent<Tournament> = useOpenDirectorEvent();
  const saved = event.saved;
  const t = saved?.t ?? null;
  const signups = useSignups(t?.id ?? "", saved?.key ?? null, t);
  const { view, state } = signups;
  const [message, setMessage] = useState<string | null>(null);
  // The sign-up whose sheet is open, by id: the sheet reads that row from the newest view.
  const [sheetFor, setSheetFor] = useState<string | null>(null);

  const say = (result: ChangeResult) => setMessage(result.ok ? null : result.message);

  if (!t || !view) {
    return (
      <Screen>
        <Text variant="muted" aria-live="polite">
          {state.notDirector ? state.problem : LOADING}
        </Text>
        {!state.notDirector && state.problem ? <Text variant="muted">{state.problem}</Text> : null}
      </Screen>
    );
  }

  const all = [...view.confirmed, ...view.waiting, ...view.cancelled, ...view.removed];
  const sheetRow = sheetFor ? (all.find((r) => r.registration.id === sheetFor) ?? null) : null;
  const nobody = view.confirmed.length + view.waiting.length + view.cancelled.length + view.removed.length === 0;

  const addAll = async () => {
    const toAdd = view.toAdd;
    const r = await event.apply((x) => addRegistrations(x, toAdd));
    setMessage(r.ok ? `${toAdd.length} added to the event` : r.message);
  };

  return (
    <Screen>
      <SignupSettingsCard view={view} toggle={signups.toggle} setSpots={signups.setSpots} onResult={say} />

      {view.locked ? <Text variant="muted">{view.locked}. Move up, Remove and Restore still work.</Text> : null}

      {state.problem || message ? (
        <View className="gap-1" role="status" aria-live="polite" accessibilityLiveRegion="polite">
          {state.problem ? <Text variant="muted">{state.problem}</Text> : null}
          {message ? <Text className="text-small">{message}</Text> : null}
        </View>
      ) : null}

      {view.toAdd.length > 0 ? (
        <Button onPress={() => void addAll()}>
          <Text>{`Add ${view.toAdd.length} to the event`}</Text>
        </Button>
      ) : null}

      {view.overCap > 0 ? (
        <Text variant="muted">
          {view.overCap === 1 ? "1 player is" : `${view.overCap} players are`} confirmed beyond the spots. Nobody is removed for it; new sign-ups go to the waiting list.
        </Text>
      ) : null}

      <Section title="Confirmed" rows={view.confirmed} empty={nobody ? "Nobody has signed up yet." : "Nobody is confirmed yet."} onOpen={setSheetFor} />
      <Section title="Waiting list" rows={view.waiting} onOpen={setSheetFor} />
      <Section title="Cancelled by the player" rows={view.cancelled} onOpen={setSheetFor} />
      <Section
        title="Removed"
        rows={view.removed}
        note="Restore puts a player back on the waiting list in the place they first signed up. If a spot is free, they are confirmed."
        onOpen={setSheetFor}
      />

      <SignupActions
        row={sheetRow}
        spotsLeft={view.spotsLeft}
        moving={state.moving}
        apply={(fn) => event.apply(fn)}
        move={signups.move}
        onDone={setMessage}
        onClose={() => setSheetFor(null)}
      />
    </Screen>
  );
}
