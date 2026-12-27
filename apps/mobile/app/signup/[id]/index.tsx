import { router, useLocalSearchParams } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Linking, Platform, View, type TextInputProps } from "react-native";
import type { SignupSummary } from "@runout/api/contract";
import { startsLine } from "@runout/domain/start-time";
import { HallRow } from "@/components/live/info-header";
import { eventDate } from "@/components/live/format";
import { useEventHall } from "@/components/live/use-live-event";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { api, route } from "@/lib/api";
import { deviceStore } from "@/lib/device-store";
import { createSignupCodes } from "@/lib/signup-codes";
import {
  buttonState,
  confirmation,
  createSignupSender,
  emptyForm,
  fetchMemberPriceLine,
  LEGAL_LINKS,
  legalPageOpener,
  openLegalPage,
  type DoneResult,
  type FieldErrors,
  type FieldKey,
  type SendState,
  type SignupForm,
} from "@/lib/signup";

// /signup/<event id>: sign up for an event or join its waiting list (PH2).
// The logic is lib/signup.ts; this file only lays it out. The form sends what the web form
// sends and nothing more. The private code in the answer goes straight to the secure store.
// Asking for notifications after Register is PH8's (a no-op until then: afterRegister).
// The old sign-up path (use-legacy) isn't wired here: lint keeps database actions out of the
// app, so a server without the route shows "This isn't available yet."

type Load = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; summary: SignupSummary | null };

// Privacy and Terms open in an in-app browser (expo-web-browser) on a phone, a new tab on the
// web build. The rules are lib/signup.ts legalPageOpener.
const openPage = legalPageOpener(Platform.OS, {
  browser: WebBrowser,
  newTab: (url) => void globalThis.open?.(url, "_blank", "noopener"),
  outside: (url) => Linking.openURL(url),
});

/** PH8 hook: after a sign-up lands. Does nothing until notifications are built. */
const afterRegister: (eventId: string) => void = () => {};

const FIELD_SPECS: { key: FieldKey; label: string; hint?: string; props: TextInputProps }[] = [
  { key: "name", label: "Name", props: { autoComplete: "name", textContentType: "name", autoCapitalize: "words" } },
  {
    key: "phone",
    label: "Phone",
    hint: "Only the host sees it. It's how they reach you.",
    props: { autoComplete: "tel", textContentType: "telephoneNumber", keyboardType: "phone-pad" },
  },
  {
    key: "email",
    label: "Email (optional)",
    props: { autoComplete: "email", textContentType: "emailAddress", keyboardType: "email-address", autoCapitalize: "none" },
  },
  { key: "fargoRating", label: "Fargo rating (optional)", props: { keyboardType: "number-pad", inputMode: "numeric" } },
  { key: "fargoId", label: "Fargo ID (optional)", props: { keyboardType: "number-pad", inputMode: "numeric" } },
  { key: "skill", label: "League skill level, 1 to 9 (optional)", props: { keyboardType: "number-pad", inputMode: "numeric" } },
];

export default function SignUpScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <Screen>{id ? <SignUp key={id} id={id} /> : <Text variant="h1">Sign up</Text>}</Screen>;
}

function SignUp({ id }: { id: string }) {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [form, setForm] = useState<SignupForm>(emptyForm);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState<SendState | null>(null);
  const [done, setDone] = useState<DoneResult | null>(null);
  const [memberLine, setMemberLine] = useState<string | null>(null);
  const stop = useRef<AbortController | null>(null);
  // Hooks before any early return: where it's played, read once (a failure leaves it out).
  const place = useEventHall(id);

  const sender = useMemo(() => createSignupSender({ api, codes: createSignupCodes(deviceStore()) }), []);

  useEffect(() => {
    const request = new AbortController();
    void (async () => {
      const r = await api.get<SignupSummary | null>(route`/events/${id}/signup`, { auth: "none", signal: request.signal });
      if (request.signal.aborted) return;
      if (!r.ok) return setLoad({ kind: "error", message: r.message });
      setLoad({ kind: "ready", summary: r.data });
      if (r.data) {
        const line = await fetchMemberPriceLine(api, id, r.data.entryFee);
        if (!request.signal.aborted) setMemberLine(line);
      }
    })();
    return () => {
      request.abort();
      stop.current?.abort();
    };
  }, [id]);

  if (load.kind === "loading") return <ActivityIndicator accessibilityLabel="Loading the sign-up" />;
  if (load.kind === "error") {
    return (
      <>
        <Text variant="h1">Sign up</Text>
        <Text role="alert">{load.message}</Text>
      </>
    );
  }

  const summary = load.summary;
  const when = [summary?.date ? eventDate(summary.date) : "", startsLine(summary?.startTime)].filter(Boolean).join(", ");
  const button = buttonState(summary);
  const entryFee = summary?.entryFee ?? 0;

  const register = async () => {
    setProblem(null);
    stop.current = new AbortController();
    const result = await sender.send(id, form, setSending, stop.current.signal);
    setSending(null);
    if (result.kind === "busy" || result.kind === "cancelled") return;
    if (result.kind === "invalid") {
      setErrors(result.errors);
      setProblem(result.message);
      return;
    }
    setErrors({});
    if (result.kind === "failed") return setProblem(result.message);
    setDone(result);
    afterRegister(id);
  };

  const edit = (key: FieldKey) => (value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => {
      if (!e[key]) return e;
      const rest = { ...e };
      delete rest[key];
      return rest;
    });
  };

  return (
    <>
      <View className="gap-1">
        <Text variant="h1">{summary?.name || "Sign up"}</Text>
        {when ? <Text variant="muted">{when}</Text> : null}
        {summary && summary.entryFee > 0 ? <Text variant="muted">Entry ${summary.entryFee}</Text> : null}
        {memberLine && !done ? <Text variant="muted">{memberLine}</Text> : null}
      </View>
      {place && <HallRow hall={place} />}

      {done ? (
        <Confirmed done={done} entryFee={entryFee} memberLine={memberLine} />
      ) : button.kind === "closed" ? (
        <Card>
          <CardHeader>
            <CardTitle>{button.message}</CardTitle>
          </CardHeader>
        </Card>
      ) : (
        <View className="gap-4">
          {button.full ? <Text>This event is full. Join the waiting list and the host will contact you if a spot opens up.</Text> : null}
          {FIELD_SPECS.map((f) => (
            <View key={f.key} className="gap-1">
              <Text variant="label" nativeID={`signup-${f.key}`}>
                {f.label}
              </Text>
              <Input
                value={form[f.key]}
                onChangeText={edit(f.key)}
                aria-labelledby={`signup-${f.key}`}
                aria-invalid={errors[f.key] ? true : undefined}
                editable={!sending}
                className={errors[f.key] ? "border-destructive" : undefined}
                {...f.props}
              />
              {f.hint ? <Text variant="caption">{f.hint}</Text> : null}
              {errors[f.key] ? (
                <Text variant="small" className="text-destructive" role="alert">
                  {errors[f.key]}
                </Text>
              ) : null}
            </View>
          ))}

          {problem ? (
            <Text role="alert" className="text-destructive">
              {problem}
            </Text>
          ) : null}
          {sending?.kind === "waiting" ? (
            <Text role="status" aria-live="polite">
              {sending.message}
            </Text>
          ) : null}

          <Button onPress={register} disabled={sending !== null} accessibilityLabel={button.label}>
            <Text>{sending?.kind === "sending" ? "Sending..." : button.label}</Text>
          </Button>
          {sending?.kind === "waiting" ? (
            <Button variant="outline" onPress={() => stop.current?.abort()}>
              <Text>Stop trying</Text>
            </Button>
          ) : null}

          <Text variant="caption">
            Your name shows on the event's list. Your phone, email and Fargo details go only to the host. Read how Runout handles them:
          </Text>
          <View className="flex-row gap-2">
            {LEGAL_LINKS.map((l) => (
              <Button key={l.page} variant="link" size="sm" onPress={() => void openLegalPage(l.page, openPage)}>
                <Text className="underline">{l.label}</Text>
              </Button>
            ))}
          </View>
        </View>
      )}
    </>
  );
}

function Confirmed({ done, entryFee, memberLine }: { done: DoneResult; entryFee: number; memberLine: string | null }) {
  const view = confirmation(done, { entryFee, memberLine });
  return (
    <Card role="status" aria-live="polite">
      <CardHeader>
        <CardTitle>{view.title}</CardTitle>
        {view.lines.map((line) => (
          <CardDescription key={line}>{line}</CardDescription>
        ))}
        {!done.codeSaved ? (
          <CardDescription>This phone couldn't keep your sign-up's private link. Ask the host if you need to change your spot.</CardDescription>
        ) : null}
      </CardHeader>
      <CardContent>
        <Button variant="outline" onPress={() => router.push("/me/signups")}>
          <Text>See all my sign-ups</Text>
        </Button>
      </CardContent>
    </Card>
  );
}
