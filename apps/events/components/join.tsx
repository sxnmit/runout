"use client";

import { useParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Logo, ThemeToggle } from "@runout/ui";
import { isSameNameSignupMessage } from "@runout/domain/names";
import { Sights, formatDate } from "@/components/ui";
import { useHydrated } from "@/lib/hydrated";
import { checkSignup, spotsLeft, type SignupInput } from "@runout/domain/signup";
import { fetchSignupInfo, register, type SignupInfo, type SignupReply } from "@/lib/signup-api";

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
  // The server's same-name refusal (#166) is about the name, so it shows under the Name field.
  const [nameProblem, setNameProblem] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [sending, setSending] = useState(false);
  const [joined, setJoined] = useState<SignupReply | null>(null);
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
    setNameProblem(null);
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
    inFlight.current = false;
    setSending(false);
    if (!result.ok && isSameNameSignupMessage(result.error)) {
      setNameProblem(result.error);
      return nameRef.current?.focus();
    }
    if (!result.ok) return setProblem(result.error);
    writeMe(form);
    setJoined(result.value);
    // Show the new name straight away rather than at the next refresh.
    const fresh = await fetchSignupInfo(id);
    if (fresh.ok && fresh.value) onChange(fresh.value);
  };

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
            </div>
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
