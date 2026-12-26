// The Sign-ups tab (DMS3, contract apps/mobile/tests/dms3-contract.md): open or close sign-ups, the
// spots, and the list in four sections (Confirmed, Waiting list, Cancelled by the player, Removed),
// with each row's actions in a bottom sheet. The list (with players' phones and emails) is read
// with the director key and kept in memory only, by lib/director/use-signups.ts. Add to event and
// Remove from players change the event through DMS1's apply, so they save offline too.
// DMS8: "Check in at the door" (N of M here) opens check-in in place of the tab, on the same list,
// so it works offline from the list loaded here; ?view=check-in opens it directly (the Round tab's
// "Back to check-in"). The event's cancelled: no button, as the web. Back to sign-ups puts the focus
// back on that button, and Add a walk-in opens the Players tab with Name focused (QA minor 3).
// Edit details (in a row's sheet) corrects the sign-up's name, phone and email through the tab's
// corrector (@runout/domain/director/correction, the web's one copy), held in memory only.
import { CORRECTION_WORDS, savedMessage, signupCorrector } from "@runout/domain/director/correction";
import type { Tournament } from "@runout/domain/engine";
import { addRegistrations, cleanName } from "@runout/domain/signup";
import { router, useLocalSearchParams } from "expo-router";
import { ChevronRight } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useOpenDirectorEvent } from "@/components/director/event-context";
import { SignupActions } from "@/components/director/signups/actions";
import { CheckIn } from "@/components/director/signups/check-in";
import { SignupRow } from "@/components/director/signups/row";
import { SignupSettingsCard } from "@/components/director/signups/settings";
import { EventHallCard } from "@/components/director/signups/hall-card";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { WALK_IN_QUERY, checkInEntry } from "@/lib/director/check-in";
import { directorPath } from "@/lib/director/events-here";
import { LOADING, type ChangeResult, type SignupRow as Row } from "@/lib/director/signups";
import { useCorrector } from "@/lib/director/use-correction";
import type { DirectorEvent } from "@/lib/director/use-director-event";
import { useSignups } from "@/lib/director/use-signups";
import { useFocusNext } from "@/lib/use-focus-next";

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
  // Check-in is open when the address says so, so "Back to check-in" from the Round tab lands in it.
  const { view: shown } = useLocalSearchParams<{ view?: string }>();
  const checkingIn = shown === "check-in";
  const { focusNext, target } = useFocusNext<"checkIn">();
  // The sheet's Edit details form: one open at a time, sent through the sign-ups controller (which reads the list again after).
  // The newest controller's edit (a new key starts a new one), for the corrector made once.
  const edit = useRef(signups.edit);
  useEffect(() => {
    edit.current = signups.edit;
  });
  const [corrector, correction] = useCorrector(() =>
    signupCorrector({
      send: async (registrationId, details) => {
        const r = await edit.current(registrationId, details);
        if (!r.ok) return { ok: false, message: r.message };
        return "phoneChanged" in r && r.phoneChanged ? { ok: true, note: CORRECTION_WORDS.phoneChanged } : { ok: true };
      },
    }),
  );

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

  const registrations = state.list?.registrations ?? [];
  const entry = checkInEntry(t, registrations);
  if (checkingIn && entry) {
    return (
      <Screen>
        <CheckIn
          t={t}
          registrations={registrations}
          apply={event.apply}
          onBack={() => {
            focusNext("checkIn");
            router.setParams({ view: "" });
          }}
          onWalkIn={() => router.replace(`${directorPath(t.id)}/players?${WALK_IN_QUERY}`)}
        />
      </Screen>
    );
  }

  const all = [...view.confirmed, ...view.waiting, ...view.cancelled, ...view.removed];
  const sheetRow = sheetFor ? (all.find((r) => r.registration.id === sheetFor) ?? null) : null;
  const nobody = view.confirmed.length + view.waiting.length + view.cancelled.length + view.removed.length === 0;

  /** Save on the open form: once the server took it, the sheet closes and the tab says so. */
  const saveCorrection = async () => {
    const name = correction ? cleanName(correction.draft.name) : "";
    if ((await corrector.save()) !== "saved") return;
    setSheetFor(null);
    setMessage(savedMessage(name, corrector.note()));
  };

  const addAll = async () => {
    const toAdd = view.toAdd;
    const r = await event.apply((x) => addRegistrations(x, toAdd));
    setMessage(r.ok ? `${toAdd.length} added to the event` : r.message);
  };

  return (
    <Screen>
      {entry ? (
        <Pressable
          ref={target("checkIn")}
          role="button"
          accessibilityRole="button"
          aria-label={`${entry.label}, ${entry.count}`}
          onPress={() => router.setParams({ view: "check-in" })}
          className="min-h-14 flex-row items-center justify-between gap-3 rounded-box border border-primary bg-card px-4 py-3 active:bg-accent"
        >
          <View className="flex-1 gap-0.5">
            <Text className="font-semibold">{entry.label}</Text>
            <Text variant="muted">{entry.count}</Text>
          </View>
          <Icon as={ChevronRight} size={20} className="text-primary" />
        </Pressable>
      ) : null}

      <SignupSettingsCard view={view} toggle={signups.toggle} setSpots={signups.setSpots} onResult={say} />

      {/* Decision 0050: put the event at a hall from here (members see their member price). */}
      {saved?.key ? <EventHallCard id={t.id} directorKey={saved.key} /> : null}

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
        correction={correction}
        corrector={corrector}
        onSaveCorrection={() => void saveCorrection()}
      />
    </Screen>
  );
}
