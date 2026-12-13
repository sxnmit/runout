"use client";

import { useParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Logo, ThemeToggle } from "@runout/ui";
import { Sights, formatDate } from "@/components/ui";
import { useHydrated } from "@/lib/hydrated";
import { canCancelSignup, checkSignup, signupLink, spotsLeft, type SignupInput } from "@runout/domain/signup";
import { useMySignup } from "@/lib/my-signup";
import { fetchSignupInfo, register, type MySignup, type SignupInfo, type SignupReply } from "@/lib/signup-api";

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

type View = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; info: SignupInfo | null };

const POLL_MS = 8000;

/** The public register page: anyone with the link can sign up. Shows names only. */
export default function Join() {
  const { id } = useParams<{ id: string }>();
  const [view, setView] = useState<View>({ kind: "loading" });

  useEffect(() => {
    let stopped = false;
    const pull = async () => {
      if (document.hidden) return;
      const result = await fetchSignupInfo(id);
      if (stopped) return;
      if (result.ok) setView({ kind: "ready", info: result.value });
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
          <ThemeToggle />
        </div>
      </header>
      <div className="content">
        {view.kind === "loading" ? (
          <p className="empty">Loading</p>
        ) : view.kind === "error" ? (
          <p className="empty">{view.message}</p>
        ) : !view.info ? (
          <p className="empty">Sign-ups are not open for this event.</p>
        ) : (
          <SignUp id={id} info={view.info} onChange={(info) => setView({ kind: "ready", info })} />
        )}
      </div>
    </main>
  );
}

function SignUp({ id, info, onChange }: { id: string; info: SignupInfo; onChange: (info: SignupInfo) => void }) {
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
  const [sending, setSending] = useState(false);
  // An answer that came without a code: a phone already on the list, or a database without codes yet.
  const [joined, setJoined] = useState<SignupReply | null>(null);
  const { mine, remember, cancel } = useMySignup(id, POLL_MS);
  // "Sign up someone else on this phone" shows the form instead of the sign-up this device holds.
  const [another, setAnother] = useState(false);
  // A second tap while the first is still in flight must not send twice.
  const inFlight = useRef(false);

  const left = spotsLeft(info.cap, info.confirmed.length);
  const set = (key: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => setEdits((x) => ({ ...x, [key]: e.target.value }));
  const digits = (key: keyof Form, max: number) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setEdits((x) => ({ ...x, [key]: e.target.value.replace(/[^0-9]/g, "").slice(0, max) }));

  const notMe = () => {
    forgetMe();
    setForgotten(true);
    setEdits({});
    setMore(false);
    setProblem(null);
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
    const result = await register(id, input);
    inFlight.current = false;
    setSending(false);
    if (!result.ok) return setProblem(result.error);
    writeMe(form);
    const reply = result.value;
    if (reply.status !== "listed" && reply.code) {
      remember(reply.code, { name: input.name.trim(), status: reply.status, withdrawnBy: null });
      setJoined(null);
      setAnother(false);
    } else {
      setJoined(reply);
    }
    await refreshInfo();
  };

  // Shows a change to the list straight away rather than at the next refresh.
  const refreshInfo = async () => {
    const fresh = await fetchSignupInfo(id);
    if (fresh.ok && fresh.value) onChange(fresh.value);
  };

  const held = mine.kind === "found" ? mine.signup : null;
  const showHeld = mine.kind === "found" && mine.signup.status !== "withdrawn" && !another;

  const when = [info.date && formatDate(info.date)].filter(Boolean).join(" · ");
  const closedReason = info.started ? "This tournament has already started." : !info.open ? "Sign-ups are closed for now." : null;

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
          {!joined && !showHeld && held?.status === "withdrawn" && (
            <div className="banner stack" style={{ gap: 4 }} role="status">
              <span className="label">{held.withdrawnBy === "player" ? "You cancelled your spot" : "You're not on the list"}</span>
              <span>
                {held.withdrawnBy !== "player"
                  ? "The host took you off the list. Ask the host if that's a mistake."
                  : closedReason
                    ? "Thanks for letting the host know."
                    : "Changed your mind? Sign up again below. You'll go to the back of the line."}
              </span>
            </div>
          )}
          {!joined && mine.kind === "dead" && (
            <p className="small muted" role="status">
              That sign-up link doesn&apos;t work any more. If you signed up again, use your newest link, or ask the host.
            </p>
          )}
          {!joined && another && held && (
            <button type="button" className="link-btn" onClick={() => setAnother(false)}>
              Back to {held.name}&apos;s sign-up
            </button>
          )}
          {joined ? (
            <div className="banner stack" style={{ gap: 4 }} role="status">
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
              {joined.status === "listed" && (
                <span className="small muted">Signed up on another phone? Open the private link from that sign-up to see or cancel it.</span>
              )}
            </div>
          ) : showHeld ? (
            <HeldSignup
              id={id}
              info={info}
              code={mine.code}
              signup={mine.signup}
              cancel={async () => {
                const refused = await cancel();
                if (!refused) await refreshInfo();
                return refused;
              }}
              onAnother={() => setAnother(true)}
            />
          ) : mine.kind === "checking" ? (
            // Not the form yet: a phone that holds a sign-up shows that instead.
            <p className="empty">Loading</p>
          ) : closedReason ? (
            <p className="empty">{closedReason}</p>
          ) : (
            <form className="card" onSubmit={submit} noValidate>
              <span className="label">{left === 0 ? "Join the waiting list" : "Sign up"}</span>
              {remembered && (
                <button type="button" className="link-btn" onClick={notMe}>
                  Not {me.name || "you"}? Clear these details
                </button>
              )}
              <label className="field">
                <span>Name</span>
                <input className="input" value={form.name} onChange={set("name")} autoComplete="name" autoCapitalize="words" />
              </label>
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
              <button className="btn primary" type="submit" disabled={sending}>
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

/** The sign-up this device holds: its status, the private link, and the way to cancel. */
function HeldSignup({
  id,
  info,
  code,
  signup,
  cancel,
  onAnother,
}: {
  id: string;
  info: SignupInfo;
  code: string;
  signup: MySignup;
  cancel: () => Promise<string | null>;
  onAnother: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const confirmed = signup.status === "confirmed";

  const yes = async () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const refused = await cancel();
    setBusy(false);
    setConfirming(false);
    if (refused) setProblem(refused);
  };

  const whatHappens = confirmed
    ? info.waitlisted > 0
      ? "Your spot goes to the next person on the waiting list."
      : "Your spot opens up for someone else."
    : "You'll come off the waiting list.";

  return (
    <div className="card stack">
      <div className="stack" style={{ gap: 4 }} role="status">
        <span className="label">{confirmed ? "You're in" : "You're on the waiting list"}</span>
        <span>{confirmed ? `Entry is $${info.entryFee}. Pay the host when you arrive.` : "The host will contact you if a spot opens up."}</span>
        <span className="small muted">Signed up as {signup.name}.</span>
      </div>
      <PrivateLink id={id} code={code} />
      {!canCancelSignup(signup.status, info.started) ? (
        <p className="small muted">The tournament has started. Ask the host if you can&apos;t play.</p>
      ) : confirming ? (
        <div className="stack" style={{ gap: 8 }} role="group" aria-label="Cancel your spot">
          <span>
            <strong>Cancel your spot?</strong> {whatHappens} You can sign up again, but you&apos;d go to the back of the line.
          </span>
          <div className="btn-row">
            <button type="button" className="btn danger" onClick={yes} disabled={busy}>
              {busy ? "Cancelling" : "Yes, cancel my spot"}
            </button>
            <button type="button" className="btn" onClick={() => setConfirming(false)} disabled={busy}>
              Keep my spot
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="btn danger" onClick={() => setConfirming(true)}>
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
