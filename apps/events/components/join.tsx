"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Logo, ThemeToggle } from "@runout/ui";
import { Sights, formatDate } from "@/components/ui";
import { Field, LoadingShape, SectionTitle } from "@/components/kit";
import { usePublicEvent } from "@/lib/use-public-event";
import "@/app/join-page.css";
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
      <div className="content join">
        {view.kind === "loading" ? (
          <LoadingShape what="Loading the event" />
        ) : view.kind === "error" ? (
          <Notice title={view.message} />
        ) : !view.info ? (
          <NotTakingSignups id={id} />
        ) : (
          <SignUp id={id} info={view.info} onChange={(info) => setView({ kind: "ready", info })} />
        )}
      </div>
    </main>
  );
}

/**
 * A closed, not-open or error state: what happened in big plain words, then one quiet
 * line on what to do next (D6). Never just a grey sentence under the logo.
 */
function Notice({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <section className="join-notice" aria-labelledby="join-notice">
      <h2 className="title" id="join-notice">
        {title}
      </h2>
      {children && <p className="muted">{children}</p>}
    </section>
  );
}

/** The event's name and date above a state, so a player knows they have the right link (D6). */
function EventName({ name, date, big, children }: { name: string; date: string; big: boolean; children?: React.ReactNode }) {
  return (
    <div className="join-head">
      <span className="eyebrow">{date ? formatDate(date) : "Pool tournament"}</span>
      <h1 className={big ? "title" : "subhead"}>{name}</h1>
      {children}
    </div>
  );
}

/**
 * The event does not take sign-ups yet. Its sign-up summary is empty then, so the name and
 * date come from the event's public copy, the one the live view reads, when it has one.
 */
function NotTakingSignups({ id }: { id: string }) {
  const { event } = usePublicEvent(id);
  return (
    <>
      {event?.name && <EventName name={event.name} date={event.date ?? ""} big={false} />}
      <Notice title="Sign-ups are not open for this event.">Ask the host if sign-ups are coming. This page shows the form as soon as they open.</Notice>
    </>
  );
}

type FieldKey = keyof Form;
type Problems = Partial<Record<FieldKey | "form", string>>;

// The order the fields are on screen, so focus goes to the first one that is wrong.
const FIELD_ORDER: FieldKey[] = ["name", "phone", "email", "fargoRating", "skill", "fargoId"];

/**
 * Which field a problem is about, from its words (packages/domain/src/signup.ts and the
 * server's refusals use the same words). Anything else is about the whole form.
 */
function fieldFor(problem: string): FieldKey | "form" {
  if (/fargo id/i.test(problem)) return "fargoId";
  if (/fargo rating/i.test(problem)) return "fargoRating";
  if (/skill level/i.test(problem)) return "skill";
  if (/email/i.test(problem)) return "email";
  if (/phone/i.test(problem)) return "phone";
  if (/your name|that name|hidden character/i.test(problem)) return "name";
  return "form";
}

function sortProblems(list: string[]): Problems {
  const out: Problems = {};
  for (const problem of list) {
    const key = fieldFor(problem);
    out[key] = out[key] ? `${out[key]} ${problem}` : problem;
  }
  return out;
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
  // Every problem at once, each under its own field (D9, D17).
  const [problems, setProblems] = useState<Problems>({});
  const [attempt, setAttempt] = useState(0);
  const [sending, setSending] = useState(false);
  const [joined, setJoined] = useState<SignupReply | null>(null);
  // A second tap while the first is still in flight must not send twice.
  const inFlight = useRef(false);
  const controls = useRef<Partial<Record<FieldKey, HTMLInputElement | null>>>({});

  // After a tap on Sign up finds problems, focus moves to the first field that is wrong.
  useEffect(() => {
    if (attempt === 0) return;
    const first = FIELD_ORDER.find((key) => problems[key]);
    if (first) controls.current[first]?.focus();
    // Only on a new attempt, not on every keystroke that clears a problem.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  const left = spotsLeft(info.cap, info.confirmed.length);
  const edit = (key: FieldKey, value: string) => {
    setEdits((x) => ({ ...x, [key]: value }));
    // Typing in a field clears its own problem; the rest stay until the next try.
    setProblems((x) => (x[key] ? { ...x, [key]: undefined } : x));
  };
  const set = (key: FieldKey) => (e: React.ChangeEvent<HTMLInputElement>) => edit(key, e.target.value);
  const digits = (key: FieldKey, max: number) => (e: React.ChangeEvent<HTMLInputElement>) =>
    edit(key, e.target.value.replace(/[^0-9]/g, "").slice(0, max));
  const keep = (key: FieldKey) => (el: HTMLInputElement | null) => {
    controls.current[key] = el;
  };

  const notMe = () => {
    forgetMe();
    setForgotten(true);
    setEdits({});
    setMore(false);
    setProblems({});
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlight.current) return;
    const input = toInput(form);
    const found = checkSignup(input);
    if (found.length > 0) {
      setProblems(sortProblems(found));
      setAttempt((n) => n + 1);
      return;
    }
    inFlight.current = true;
    setSending(true);
    setProblems({});
    const result = await register(id, input);
    inFlight.current = false;
    setSending(false);
    if (!result.ok) {
      setProblems(sortProblems([result.error]));
      setAttempt((n) => n + 1);
      return;
    }
    writeMe(form);
    setJoined(result.value);
    // Show the new name straight away rather than at the next refresh.
    const fresh = await fetchSignupInfo(id);
    if (fresh.ok && fresh.value) onChange(fresh.value);
  };

  const closed = info.started ? "This tournament has already started." : !info.open ? "Sign-ups are closed for now." : null;
  const full = left === 0;
  const action = full ? "Join the waiting list" : "Sign up";
  // Spots and the entry fee are the medium line under the name (D9, D28).
  const facts = (
    <p className="join-facts">
      {left == null ? (
        <span>
          <strong>{info.confirmed.length}</strong> signed up
        </span>
      ) : (
        <span>
          <strong>{left}</strong> of {info.cap} spots left
        </span>
      )}
      {info.entryFee > 0 && (
        <span>
          Entry <strong>${info.entryFee}</strong>
        </span>
      )}
    </p>
  );
  // Before signing up the event is the big thing; after, the answer is (D5).
  const focusOnForm = !joined && !closed;

  return (
    <>
      <EventName name={info.name} date={info.date} big={focusOnForm}>
        {!info.started && facts}
      </EventName>
      <Sights />
      <div className="live-grid join-grid">
        <div className="stack">
          {joined ? (
            <section className={`banner join-result${joined.status === "confirmed" ? " in" : ""}`} role="status" aria-labelledby="join-result">
              <h2 className="title" id="join-result">
                {joined.status === "listed" ? "You're on the list" : joined.status === "confirmed" ? "You're in" : "You're on the waiting list"}
              </h2>
              <p>
                {joined.status === "listed"
                  ? "This number is already signed up for this event. Ask the host if you're not sure about your spot."
                  : joined.status === "confirmed"
                    ? `Entry is $${info.entryFee}. Pay the host when you arrive.`
                    : "The host will contact you if a spot opens up."}
              </p>
            </section>
          ) : closed ? (
            <Notice title={closed}>
              {info.started ? (
                <Link className="link-btn" href={`/live/${id}`}>
                  Follow the results live
                </Link>
              ) : (
                "The host may open them again. This page updates on its own."
              )}
            </Notice>
          ) : (
            <form className="card join-form" onSubmit={submit} noValidate aria-label={action}>
              {full && <p className="small muted">The event is full. Join the waiting list and the host will contact you if a spot opens up.</p>}
              {remembered && (
                <button type="button" className="link-btn" onClick={notMe}>
                  Not {me.name || "you"}? Clear these details
                </button>
              )}
              <Field label="Name" error={problems.name}>
                {(c) => <input {...c} ref={keep("name")} className="input" value={form.name} onChange={set("name")} autoComplete="name" autoCapitalize="words" />}
              </Field>
              <Field label="Phone" error={problems.phone} hint="Only the host sees your phone and email. Everyone else sees your name." hintId="contact-note">
                {(c) => <input {...c} ref={keep("phone")} className="input" type="tel" inputMode="tel" value={form.phone} onChange={set("phone")} autoComplete="tel" />}
              </Field>
              {showMore ? (
                <>
                  <Field label="Email" optional error={problems.email}>
                    {(c) => <input {...c} ref={keep("email")} className="input" type="email" value={form.email} onChange={set("email")} autoComplete="email" />}
                  </Field>
                  <Field label="Fargo rating" optional error={problems.fargoRating}>
                    {(c) => <input {...c} ref={keep("fargoRating")} className="input digits-3" inputMode="numeric" value={form.fargoRating} onChange={digits("fargoRating", 3)} />}
                  </Field>
                  <Field label="League skill level" optional hint="A number from 1 to 9" error={problems.skill}>
                    {(c) => <input {...c} ref={keep("skill")} className="input digits-1" inputMode="numeric" value={form.skill} onChange={digits("skill", 1)} />}
                  </Field>
                  <Field label="Fargo ID" optional error={problems.fargoId}>
                    {(c) => <input {...c} ref={keep("fargoId")} className="input digits-12" inputMode="numeric" value={form.fargoId} onChange={digits("fargoId", 12)} />}
                  </Field>
                </>
              ) : (
                <button type="button" className="link-btn" onClick={() => setMore(true)}>
                  Add email or rating (optional)
                </button>
              )}
              {problems.form && (
                <p className="field-error form-error" role="alert">
                  {problems.form}
                </p>
              )}
              <button className="btn primary block" type="submit" disabled={sending}>
                {sending ? "Signing up" : action}
              </button>
            </form>
          )}
        </div>
        <section className="section" aria-labelledby="signed-up">
          <SectionTitle id="signed-up" count={info.confirmed.length}>
            Signed up
          </SectionTitle>
          {info.confirmed.length === 0 ? (
            <p className="small muted">Nobody yet. Be the first.</p>
          ) : (
            <ol className="list plain-list">
              {info.confirmed.map((name, i) => (
                <li key={i} className="list-row">
                  <span className="join-number" aria-hidden="true">
                    {i + 1}
                  </span>
                  <strong>{name}</strong>
                </li>
              ))}
            </ol>
          )}
          {info.waitlisted > 0 && <p className="small muted">{info.waitlisted} on the waiting list</p>}
        </section>
      </div>
    </>
  );
}
