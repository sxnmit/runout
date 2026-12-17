"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Logo, ThemeToggle } from "@runout/ui";
<<<<<<< HEAD
import { CancelledNotice, FinishedNotice, GoneNotice, Sights, formatDate } from "@/components/ui";
=======
import { isSameNameSignupMessage } from "@runout/domain/names";
import { Sights, formatDate } from "@/components/ui";
>>>>>>> b13e9e20f38de5ff0d5c8d62404b6e694dc1cef8
import { useHydrated } from "@/lib/hydrated";
import { canCancelSignup, checkSignup, cleanName, signupLink, spotsLeft, type SignupInput } from "@runout/domain/signup";
import { useMySignup, type MySignupOnDevice } from "@/lib/my-signup";
import { noCodeHint } from "@/lib/no-code-hint";
import { fetchSignupInfo, fetchStanding, register, type MySignup, type SignupInfo, type SignupReply, type Standing } from "@/lib/signup-api";
import { updateMySignups, withSignup } from "@/lib/my-signups";
import { stateAtSignup } from "@runout/domain/my-signups";
import { MySignupsLink } from "@/components/my-signups";

type Form = { name: string; phone: string; email: string; fargoRating: string; skill: string; fargoId: string };
const EMPTY: Form = { name: "", phone: "", email: "", fargoRating: "", skill: "", fargoId: "" };

// This phone remembers who it belongs to, so signing up again is two taps.
// On a shared device, "Not you?" forgets it.
const ME = "runout:me";
function readMe(): Form {
  try {
    const raw = localStorage.getItem(ME);
    return raw ? { ...EMPTY, ...(JSON.parse(raw) as Partial<Form>) } : EMPTY;
  } catch {
    return EMPTY;
  }
}
function writeMe(form: Form) {
  try {
    localStorage.setItem(ME, JSON.stringify(form));
  } catch {
    // Nothing to do: the player just types it again next time.
  }
}
function forgetMe() {
  try {
    localStorage.removeItem(ME);
  } catch {
    // Nothing was stored, so there is nothing to forget.
  }
}

const toInput = (f: Form): SignupInput => ({
  name: f.name,
  phone: f.phone,
  email: f.email,
  fargoRating: f.fargoRating === "" ? null : Number(f.fargoRating),
  skill: f.skill === "" ? null : Number(f.skill),
  fargoId: f.fargoId,
});

type View = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; info: SignupInfo | null; standing: Standing };

const POLL_MS = 8000;

/** The public register page: anyone with the link can sign up. Shows names only. */
export default function Join() {
  const { id } = useParams<{ id: string }>();
  // First, before anything is fetched: a private link's code leaves the address
  // bar straight away, even if the page then fails to load (#146).
  const device = useMySignup(id, POLL_MS);
  const [view, setView] = useState<View>({ kind: "loading" });

  useEffect(() => {
    let stopped = false;
    const pull = async () => {
      if (document.hidden) return;
      // The settings say whether sign-up is open; the public copy says whether the event was called off or deleted.
      const [result, standing] = await Promise.all([fetchSignupInfo(id), fetchStanding(id)]);
      if (stopped) return;
      // Gone or over: nothing to sign up for, whatever the sign-up settings say.
      if (standing.kind === "deleted" || standing.kind === "finished") setView({ kind: "ready", info: null, standing });
      else if (result.ok) setView({ kind: "ready", info: result.value, standing });
      // A blip after the page has loaded should not replace what is on screen.
      else setView((now) => (now.kind === "ready" ? now : { kind: "error", message: result.scriptMissing ? "Sign-up is not available yet." : result.error }));
    };
    void pull();
    const timer = setInterval(pull, POLL_MS);
    document.addEventListener("visibilitychange", pull);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", pull);
    };
  }, [id]);

  return (
    <main className="app wide">
      <header className="top">
        <Logo />
        <div className="top-actions">
          <MySignupsLink always />
          <ThemeToggle />
        </div>
      </header>
      <div className="content">
        {view.kind === "loading" ? (
          <p className="empty">Loading</p>
        ) : view.kind === "error" ? (
          <p className="empty">{view.message}</p>
        ) : view.standing.kind === "deleted" ? (
          <GoneNotice />
        ) : view.standing.kind === "cancelled" ? (
          <CancelledNotice cancelled={view.standing.cancelled} />
        ) : view.standing.kind === "finished" ? (
          <FinishedNotice id={id} />
        ) : !view.info ? (
          <p className="empty">Sign-ups are not open for this event.</p>
        ) : (
          <SignUp
            id={id}
            info={view.info}
            device={device}
            onChange={(info) => setView((now) => (now.kind === "ready" ? { ...now, info } : now))}
            onFinished={(standing) => setView({ kind: "ready", info: null, standing })}
          />
        )}
      </div>
    </main>
  );
}

function SignUp({
  id,
  info,
  device,
  onChange,
  onFinished,
}: {
  id: string;
  info: SignupInfo;
  device: MySignupOnDevice;
  onChange: (info: SignupInfo) => void;
  onFinished: (standing: Standing) => void;
}) {
  const hydrated = useHydrated();
  const [forgotten, setForgotten] = useState(false);
  const me = useMemo(() => (hydrated && !forgotten ? readMe() : EMPTY), [hydrated, forgotten]);
  const remembered = Boolean(me.name || me.phone);
  const [edits, setEdits] = useState<Partial<Form>>({});
  const form: Form = { ...me, ...edits };
  const [more, setMore] = useState(false);
  // Optional details this phone remembers are shown, not sent unseen.
  const showMore = more || Boolean(me.email || me.fargoRating || me.skill || me.fargoId);
  const [problem, setProblem] = useState<string | null>(null);
  // The server's same-name refusal (#166) is about the name, so it shows under the Name field.
  const [nameProblem, setNameProblem] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [sending, setSending] = useState(false);
  // An answer that came without a code: a phone already on the list, or a database without codes yet.
  const [joined, setJoined] = useState<SignupReply | null>(null);
  const { mine, remember, cancel, forget } = device;
  // "Sign up someone else on this phone" shows the form instead of the sign-up this device holds.
  const [another, setAnother] = useState(false);
  // "Forget this sign-up on this phone" just happened: say so once.
  const [forgotHere, setForgotHere] = useState(false);
  // A second tap while the first is still in flight must not send twice.
  const inFlight = useRef(false);
  // The status line is always in the page, so a screen reader reads out each
  // change to it; focus moves to it when the button that was tapped goes away.
  const statusRef = useRef<HTMLDivElement>(null);
  const [focusStatus, setFocusStatus] = useState(0);
  useEffect(() => {
    if (focusStatus) statusRef.current?.focus();
  }, [focusStatus]);
  const nameRef = useRef<HTMLInputElement>(null);
  // "Clear these details" would also forget a sign-up this phone still holds:
  // ask first, as "Forget this sign-up" does.
  const [askClear, setAskClear] = useState(false);
  const clearQuestion = useRef<HTMLParagraphElement>(null);
  const clearButton = useRef<HTMLButtonElement>(null);
  const clearAsked = useRef(false);
  useEffect(() => {
    if (askClear) clearQuestion.current?.focus();
    else if (clearAsked.current) clearButton.current?.focus();
    clearAsked.current = askClear;
  }, [askClear]);

  const left = spotsLeft(info.cap, info.confirmed.length);
  const set = (key: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => setEdits((x) => ({ ...x, [key]: e.target.value }));
  const digits = (key: keyof Form, max: number) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setEdits((x) => ({ ...x, [key]: e.target.value.replace(/[^0-9]/g, "").slice(0, max) }));

  // On a shared phone the next person clears the details and the sign-up this
  // phone holds, so they can't see or cancel it (#146).
  const notMe = () => {
    forgetMe();
    forget();
    setForgotten(true);
    setEdits({});
    setMore(false);
    setProblem(null);
<<<<<<< HEAD
    setJoined(null);
    setAnother(false);
    setForgotHere(false);
    clearAsked.current = false;
    setAskClear(false);
    nameRef.current?.focus();
  };

  const forgetHeld = () => {
    forget();
    setAnother(false);
    setForgotHere(true);
    setFocusStatus((n) => n + 1);
=======
    setNameProblem(null);
>>>>>>> b13e9e20f38de5ff0d5c8d62404b6e694dc1cef8
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlight.current) return;
    const input = toInput(form);
    const problems = checkSignup(input);
    if (problems.length > 0) return setProblem(problems[0]);
    inFlight.current = true;
    setSending(true);
    setProblem(null);
    setNameProblem(null);
    const result = await register(id, input);
    if (!result.ok) {
      // The event finished after this page loaded. The old path's refusal
      // still says "already started", so show what a reload would: the
      // finished notice with the results link.
      const standing = await fetchStanding(id);
      inFlight.current = false;
      setSending(false);
      if (standing.kind === "finished") return onFinished(standing);
      return setProblem(result.error);
    }
    inFlight.current = false;
    setSending(false);
<<<<<<< HEAD
=======
    if (!result.ok && isSameNameSignupMessage(result.error)) {
      setNameProblem(result.error);
      return nameRef.current?.focus();
    }
    if (!result.ok) return setProblem(result.error);
>>>>>>> b13e9e20f38de5ff0d5c8d62404b6e694dc1cef8
    writeMe(form);
    const reply = result.value;
    addToMySignups(id, info, input.name, reply.status);
    if (reply.status !== "listed" && reply.code) {
      remember(reply.code, { name: input.name.trim(), status: reply.status, withdrawnBy: null });
      setJoined(null);
      setAnother(false);
      setAskClear(false);
    } else {
      setJoined(reply);
    }
    setForgotHere(false);
    // The form and its button are gone: take focus to what happened.
    setFocusStatus((n) => n + 1);
    await refreshInfo();
  };

  // Shows a change to the list straight away rather than at the next refresh.
  const refreshInfo = async () => {
    const fresh = await fetchSignupInfo(id);
    if (fresh.ok && fresh.value) onChange(fresh.value);
  };

  const held = mine.kind === "found" ? mine.signup : null;
  const showHeld = mine.kind === "found" && mine.signup.status !== "withdrawn" && !another;
  // Something on this device to forget: the details it remembers, or a sign-up it holds.
  const clearable = remembered || mine.kind === "found" || mine.kind === "unknown";
  // A sign-up this phone holds that is (or may still be) on the list: clearing
  // forgets it, and a sign-up from the form replaces it (one per event).
  const holdsLive = (mine.kind === "found" && mine.signup.status !== "withdrawn") || mine.kind === "unknown";
  const holder = held && held.status !== "withdrawn" ? held.name : null;

  const when = [info.date && formatDate(info.date)].filter(Boolean).join(" · ");
  const closedReason = info.started ? "This tournament has already started." : !info.open ? "Sign-ups are closed for now." : null;

  // What the status line says: one message at a time.
  let status: ReactNode = null;
  if (joined) {
    status = (
      <div className="banner stack" style={{ gap: 4 }}>
        <span className="label">
          {joined.status === "listed" ? "You're on the list" : joined.status === "confirmed" ? "You're in" : "You're on the waiting list"}
        </span>
        <span>
          {joined.status === "listed"
            ? "This number is already signed up for this event. Ask the host if you're not sure about your spot."
            : joined.status === "confirmed"
              ? `Entry is $${info.entryFee}. Pay the host when you arrive.`
              : "The host will contact you if a spot opens up."}
        </span>
        {/* No private code came to this phone. Point to a link only where one was
            given (lib/no-code-hint.ts); otherwise say who can take the spot off. */}
        <span className="small muted">{noCodeHint(joined)}</span>
        <Link href="/me" className="link-btn">
          See all my sign-ups
        </Link>
      </div>
    );
  } else if (showHeld && held) {
    const confirmed = held.status === "confirmed";
    status = (
      <div className="banner stack" style={{ gap: 4 }}>
        <span className="label">{confirmed ? "You're in" : "You're on the waiting list"}</span>
        <span>{confirmed ? `Entry is $${info.entryFee}. Pay the host when you arrive.` : "The host will contact you if a spot opens up."}</span>
        <span className="small muted">Signed up as {held.name}.</span>
        <Link href="/me" className="link-btn">
          See all my sign-ups
        </Link>
      </div>
    );
  } else if (held?.status === "withdrawn") {
    status = (
      <div className="banner stack" style={{ gap: 4 }}>
        <span className="label">{held.withdrawnBy === "player" ? "You cancelled your spot" : "You're not on the list"}</span>
        <span>
          {held.withdrawnBy !== "player"
            ? "The host took you off the list. Ask the host if that's a mistake."
            : closedReason
              ? "Thanks for letting the host know."
              : "Changed your mind? Sign up again below. You'll go to the back of the line."}
        </span>
      </div>
    );
  } else if (mine.kind === "dead") {
    status = <p className="small muted">That sign-up link doesn&apos;t work any more. If you signed up again, use your newest link, or ask the host.</p>;
  } else if (forgotHere) {
    status = <p className="small muted">This phone has forgotten that sign-up. Its private link still opens it.</p>;
  }

  return (
    <>
      <div className="round-head">
        <div className="stack" style={{ gap: 2 }}>
          <span className="eyebrow">{when || "Pool tournament"}</span>
          <h1 className="title">{info.name}</h1>
        </div>
        <div className="stats">
          {left == null ? (
            <span>
              <strong>{info.confirmed.length}</strong> signed up
            </span>
          ) : (
            <span>
              <strong>{left}</strong> of {info.cap} spots left
            </span>
          )}
        </div>
      </div>
      <Sights />
      <div className="live-grid">
        <div className="stack">
          <div ref={statusRef} className="live" role="status" tabIndex={-1}>
            {status}
          </div>
          {!joined && another && held && (
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                setAnother(false);
                setAskClear(false);
              }}
            >
              Back to {held.name}&apos;s sign-up
            </button>
          )}
          {joined ? null : showHeld ? (
            <HeldSignup
              id={id}
              info={info}
              code={mine.code}
              signup={mine.signup}
              cancel={async () => {
                const refused = await cancel();
                if (!refused) {
                  setFocusStatus((n) => n + 1);
                  await refreshInfo();
                }
                return refused;
              }}
              onAnother={() => setAnother(true)}
              onForget={forgetHeld}
            />
          ) : mine.kind === "checking" ? (
            // Not the form yet: a phone that holds a sign-up shows that instead.
            <p className="empty">Loading</p>
          ) : closedReason ? (
            <p className="empty">{closedReason}</p>
          ) : (
            <form className="card" onSubmit={submit} noValidate>
              <span className="label">{left === 0 ? "Join the waiting list" : "Sign up"}</span>
              {holdsLive && (
                <p id="replaces-note" className="small muted" style={{ margin: 0 }}>
                  {holder
                    ? `Go back to ${holder}'s sign-up to copy its private link first: signing someone up here replaces it on this phone.`
                    : "This phone holds a sign-up that didn't load just now. Signing someone up here replaces it on this phone, so copy its private link first."}
                </p>
              )}
              {/* The sign-up didn't load, so its card with the link isn't on the page: the link is offered here instead. */}
              {mine.kind === "unknown" && <PrivateLink id={id} code={mine.code} />}
              {clearable &&
                (askClear ? (
                  <div className="stack" style={{ gap: 8 }} role="group" aria-label="Clear these details">
                    <p ref={clearQuestion} tabIndex={-1} style={{ margin: 0 }}>
                      <strong>Clear these details?</strong> This phone also forgets {holder ? `${holder}'s` : "its"} sign-up. The spot
                      stays, and the private link is then the only way back to it.
                    </p>
                    <div className="btn-row">
                      <button type="button" className="btn" onClick={notMe}>
                        Clear and forget it
                      </button>
                      <button type="button" className="btn" onClick={() => setAskClear(false)}>
                        Keep it here
                      </button>
                    </div>
                  </div>
                ) : (
                  <button type="button" ref={clearButton} className="link-btn" onClick={holdsLive ? () => setAskClear(true) : notMe}>
                    Not {me.name || held?.name || "you"}? Clear these details
                  </button>
                ))}
              <label className="field">
                <span>Name</span>
<<<<<<< HEAD
                <input ref={nameRef} className="input" value={form.name} onChange={set("name")} autoComplete="name" autoCapitalize="words" />
=======
                <input
                  ref={nameRef}
                  className="input"
                  value={form.name}
                  onChange={(e) => {
                    setNameProblem(null);
                    set("name")(e);
                  }}
                  autoComplete="name"
                  autoCapitalize="words"
                  aria-invalid={nameProblem ? true : undefined}
                  aria-describedby={nameProblem ? "name-problem" : undefined}
                />
>>>>>>> b13e9e20f38de5ff0d5c8d62404b6e694dc1cef8
              </label>
              {nameProblem && (
                <p id="name-problem" className="small" role="alert" style={{ color: "var(--warn)", fontWeight: 600 }}>
                  {nameProblem}
                </p>
              )}
              <div className="field">
                <label htmlFor="signup-phone">Phone</label>
                <input
                  id="signup-phone"
                  className="input"
                  type="tel"
                  inputMode="tel"
                  value={form.phone}
                  onChange={set("phone")}
                  autoComplete="tel"
                  aria-describedby="contact-note"
                />
                {/* Outside the label, so the field's name stays "Phone". */}
                <span id="contact-note" className="small muted">
                  Only the host sees your phone and email. Everyone else sees your name.
                </span>
              </div>
              {showMore ? (
                <>
                  <label className="field">
                    <span>Email</span>
                    <input className="input" type="email" value={form.email} onChange={set("email")} autoComplete="email" />
                  </label>
                  <label className="field">
                    <span>Fargo rating</span>
                    <input className="input" inputMode="numeric" value={form.fargoRating} onChange={digits("fargoRating", 3)} />
                  </label>
                  <label className="field">
                    <span>League skill level (1 to 9)</span>
                    <input className="input" inputMode="numeric" value={form.skill} onChange={digits("skill", 1)} />
                  </label>
                  <label className="field">
                    <span>Fargo ID</span>
                    <input className="input" inputMode="numeric" value={form.fargoId} onChange={digits("fargoId", 12)} />
                  </label>
                </>
              ) : (
                <button type="button" className="link-btn" onClick={() => setMore(true)}>
                  Add email or rating (optional)
                </button>
              )}
              {problem && (
                <p className="small" role="alert" style={{ color: "var(--warn)", fontWeight: 600 }}>
                  {problem}
                </p>
              )}
              <button className="btn primary" type="submit" disabled={sending} aria-describedby={holdsLive ? "replaces-note" : undefined}>
                {sending ? "Signing up" : left === 0 ? "Join the waiting list" : "Sign up"}
              </button>
            </form>
          )}
        </div>
        <div className="stack" style={{ gap: 6 }}>
          <span className="label muted">Signed up ({info.confirmed.length})</span>
          {info.confirmed.length === 0 ? (
            <p className="empty">Nobody yet. Be the first.</p>
          ) : (
            <div className="list">
              {info.confirmed.map((name, i) => (
                <div key={i} className="list-row">
                  <strong>
                    {i + 1}. {name}
                  </strong>
                </div>
              ))}
            </div>
          )}
          {info.waitlisted > 0 && <p className="small muted">{info.waitlisted} on the waiting list</p>}
        </div>
      </div>
    </>
  );
}

/** This device's list of sign-ups (/me) keeps the event, the name typed and the answer; never the phone or email. */
function addToMySignups(id: string, info: SignupInfo, name: string, reply: SignupReply["status"]) {
  const at = Date.now();
  const last = { state: stateAtSignup(reply, info.waitlisted), checkedAt: at };
  updateMySignups((now) => withSignup(now, { eventId: id, eventName: info.name, eventDate: info.date, name: cleanName(name), signedUpAt: at, reply, last }));
}

/** The sign-up this device holds: the private link, the way to cancel, and the way to forget it here. Its status is in the page's status line. */
function HeldSignup({
  id,
  info,
  code,
  signup,
  cancel,
  onAnother,
  onForget,
}: {
  id: string;
  info: SignupInfo;
  code: string;
  signup: MySignup;
  cancel: () => Promise<string | null>;
  onAnother: () => void;
  onForget: () => void;
}) {
  // Which confirm is open, if any.
  const [asking, setAsking] = useState<"cancel" | "forget" | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const confirmed = signup.status === "confirmed";

  // The tapped button goes away when its confirm opens, so focus goes to the
  // confirm's question; "Keep" brings it back to the button that opened it.
  const question = useRef<HTMLParagraphElement>(null);
  const opener = useRef<{ cancel: HTMLButtonElement | null; forget: HTMLButtonElement | null }>({ cancel: null, forget: null });
  const last = useRef<"cancel" | "forget" | null>(null);
  useEffect(() => {
    if (asking) question.current?.focus();
    else if (last.current) opener.current[last.current]?.focus();
    last.current = asking;
  }, [asking]);

  const yes = async () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const refused = await cancel();
    setBusy(false);
    setAsking(null);
    if (refused) setProblem(refused);
  };

  const whatHappens = confirmed
    ? info.waitlisted > 0
      ? "Your spot goes to the next person on the waiting list."
      : "Your spot opens up for someone else."
    : "You'll come off the waiting list.";

  return (
    <div className="card stack">
      <PrivateLink id={id} code={code} />
      {!canCancelSignup(signup.status, info.started) ? (
        <p className="small muted">The tournament has started. Ask the host if you can&apos;t play.</p>
      ) : asking === "cancel" ? (
        <div className="stack" style={{ gap: 8 }} role="group" aria-label="Cancel your spot">
          <p ref={question} tabIndex={-1} style={{ margin: 0 }}>
            <strong>Cancel your spot?</strong> {whatHappens} You can sign up again, but you&apos;d go to the back of the line.
          </p>
          <div className="btn-row">
            <button type="button" className="btn danger" onClick={yes} disabled={busy}>
              {busy ? "Cancelling" : "Yes, cancel my spot"}
            </button>
            <button type="button" className="btn" onClick={() => setAsking(null)} disabled={busy}>
              Keep my spot
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          className="btn danger"
          ref={(b) => {
            opener.current.cancel = b;
          }}
          onClick={() => setAsking("cancel")}
          disabled={asking !== null}
        >
          Can&apos;t make it? Cancel my spot
        </button>
      )}
      {problem && (
        <p className="small" role="alert" style={{ color: "var(--warn)", fontWeight: 600 }}>
          {problem}
        </p>
      )}
      <button type="button" className="link-btn" onClick={onAnother}>
        Sign up someone else on this phone
      </button>
      {asking === "forget" ? (
        <div className="stack" style={{ gap: 8 }} role="group" aria-label="Forget this sign-up on this phone">
          <p ref={question} tabIndex={-1} style={{ margin: 0 }}>
            <strong>Forget this sign-up on this phone?</strong> Your spot stays. Your private link is then the only way back to it.
          </p>
          <div className="btn-row">
            <button type="button" className="btn" onClick={onForget}>
              Forget it on this phone
            </button>
            <button type="button" className="btn" onClick={() => setAsking(null)}>
              Keep it here
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          className="link-btn"
          ref={(b) => {
            opener.current.forget = b;
          }}
          onClick={() => setAsking("forget")}
          disabled={asking !== null}
        >
          Forget this sign-up on this phone
        </button>
      )}
    </div>
  );
}

/**
 * The private link to this sign-up, to keep for another phone. Texts are off,
 * so the player keeps it themselves: copied into their notes or sent to
 * themselves. When the copy fails, the link is shown to copy by hand.
 */
function PrivateLink({ id, code }: { id: string; code: string }) {
  // The link to copy by hand, once copying it failed.
  const [copied, setCopied] = useState<"no" | "yes" | { failed: string }>("no");
  const copy = async () => {
    const link = signupLink(window.location.origin, id, code);
    try {
      await navigator.clipboard.writeText(link);
      setCopied("yes");
    } catch {
      setCopied({ failed: link });
    }
  };
  return (
    <div className="stack" style={{ gap: 6 }}>
      <span className="label muted">Your private link</span>
      <span className="small muted" id="private-link-note">
        Keep it to see or cancel your sign-up from any phone. Anyone with it can cancel your spot, so don&apos;t share it.
      </span>
      {typeof copied === "object" ? (
        <label className="field">
          <span>Copy this link</span>
          <input className="input" readOnly value={copied.failed} onFocus={(e) => e.target.select()} aria-describedby="private-link-note" />
        </label>
      ) : (
        <button type="button" className="btn" onClick={copy} aria-describedby="private-link-note">
          {copied === "yes" ? "Link copied" : "Copy my private link"}
        </button>
      )}
    </div>
  );
}
