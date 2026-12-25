// The director's claim code on a typed-in walk-in's row (decision 0046), as on the web's
// Players tab: "Claim code" makes a one-time code and shows it large, for the player to read
// off this screen in person and type on their own signed-in account. The code lives in this
// component's memory only (never saved on the phone) and leaves the screen when it runs out
// or on Done. "Remove account link" undoes a wrong claim, after a second tap.
import { useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { CLAIM_CODE_HOW, CLAIM_REMOVE_CONFIRM, formatClaimCode } from "@runout/domain/claims";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { apiBaseFromEnv } from "@/lib/api";
import { createClaimServer, makeClaimCode, removeClaim, type ClaimServer } from "@/lib/claim";

export const CODE_RAN_OUT = "That code ran out. Make a new one if they still need it.";

const timeOf = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export function ClaimCode({ eventId, entryId, name, directorKey, server }: { eventId: string; entryId: string; name: string; directorKey: string; server?: ClaimServer }) {
  const claims = useMemo(() => server ?? createClaimServer({ origin: apiBaseFromEnv() }), [server]);
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState<{ code: string; expiresAt: string } | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    if (!shown) return;
    const t = setTimeout(() => {
      setShown(null);
      setNote({ ok: true, message: CODE_RAN_OUT });
    }, Math.max(0, Date.parse(shown.expiresAt) - Date.now()));
    return () => clearTimeout(t);
  }, [shown]);

  const request = { id: eventId, key: directorKey, entryId };
  const make = async () => {
    setOpen(true);
    setBusy(true);
    setNote(null);
    setAsking(false);
    const r = await makeClaimCode(claims, request);
    setBusy(false);
    if (!r.ok) return setNote({ ok: false, message: r.message });
    setShown({ code: r.code, expiresAt: r.expiresAt });
  };
  const remove = async () => {
    setBusy(true);
    setNote(null);
    const r = await removeClaim(claims, request);
    setBusy(false);
    setAsking(false);
    if (r.ok) setShown(null);
    setNote(r);
  };
  const close = () => {
    setOpen(false);
    setShown(null);
    setAsking(false);
    setNote(null);
  };

  if (!open) {
    return (
      <Button variant="outline" size="sm" disabled={busy} onPress={() => void make()} aria-label={`Claim code for ${name}`}>
        <Text>Claim code</Text>
      </Button>
    );
  }

  return (
    <View className="gap-2 rounded-control border border-border border-l-4 border-l-primary bg-card p-3" aria-live="polite">
      {shown ? (
        <>
          <Text variant="muted">Claim code for {name}</Text>
          <Text
            className="text-4xl font-bold tracking-widest text-foreground"
            numberOfLines={1}
            adjustsFontSizeToFit
            accessibilityLabel={`Claim code ${shown.code.split("").join(" ")}`}
          >
            {formatClaimCode(shown.code)}
          </Text>
          <Text variant="caption">
            Works until {timeOf(shown.expiresAt)}. {CLAIM_CODE_HOW}
          </Text>
        </>
      ) : (
        <Text variant="muted">{busy ? "Making a code…" : `Claim code for ${name}`}</Text>
      )}
      {note ? (
        <Text variant="caption" className={note.ok ? undefined : "text-destructive"} role={note.ok ? undefined : "alert"}>
          {note.message}
        </Text>
      ) : null}
      {asking ? (
        <View className="gap-2" role="alert">
          <Text>{CLAIM_REMOVE_CONFIRM}</Text>
          <View className="flex-row flex-wrap gap-2">
            <Button variant="destructive" size="sm" disabled={busy} onPress={() => void remove()}>
              <Text>Yes, remove the link</Text>
            </Button>
            <Button variant="outline" size="sm" disabled={busy} onPress={() => setAsking(false)}>
              <Text>Keep it</Text>
            </Button>
          </View>
        </View>
      ) : (
        <View className="flex-row flex-wrap gap-2">
          <Button size="sm" disabled={busy} onPress={close}>
            <Text>Done</Text>
          </Button>
          <Button variant="outline" size="sm" disabled={busy} onPress={() => void make()}>
            <Text>New code</Text>
          </Button>
          <Button variant="outline" size="sm" disabled={busy} onPress={() => setAsking(true)}>
            <Text>Remove account link</Text>
          </Button>
        </View>
      )}
    </View>
  );
}
