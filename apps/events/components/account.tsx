"use client";

// The account pages: sign up, sign in (password or emailed link), forgot and
// reset password, and the account itself (finish the profile with consent,
// change the name, link sign-ups made on this device, change the sign-in email
// (components/sign-in-email.tsx), marketing on or off,
// download your data, sign out here or everywhere, delete the account).
// Sign-in is Supabase Auth's (lib/auth.ts); the account is our server's
// (lib/use-account.ts). Public wording: sunny-review.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Logo } from "@runout/ui";
import { DELETE_CONFIRMATION, MIN_PASSWORD_LENGTH, checkDisplayName } from "@runout/domain/accounts";
import type { AccountReply } from "@runout/api/account-contract";
import type { AccountClient } from "@runout/api/account-client";
import { afterSignIn, authClient, sendMagicLink, sendReset, setNewPassword, signIn, signOut, signUp, type Step } from "@/lib/auth";
import { linkableSignups, type Linkable } from "@/lib/account-links";
import { useAccount } from "@/lib/use-account";
import { SignInEmail } from "@/components/sign-in-email";
import { waitingInvite } from "@/lib/venue-invite";
import { adminLinks } from "@/lib/admin/links";
import "@/app/account.css";
import { ClaimPastResults } from "./claim-past-results";
import { DeviceAccess } from "./device-access";

export function Page({ eyebrow, title, children }: { eyebrow: string; title: string; children: React.ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <main className="app">
      <header className="top">
        <Logo />
      </header>
      <div className="content account">
        <div className="stack" style={{ gap: 2 }}>
          <span className="eyebrow">{eyebrow}</span>
          <h1 className="title account-heading" ref={heading} tabIndex={-1}>
            {title}
          </h1>
        </div>
        {children}
      </div>
    </main>
  );
}

export const OFF = "Accounts aren't switched on here yet.";

/** What a sent form says: a status line when it went, the message by its field when it didn't. */
function Said({ step, field }: { step: Step | null; field?: "email" | "password" | null }) {
  if (!step) return null;
  if (step.ok) return field === undefined ? <p className="banner" role="status">{step.message}</p> : null;
  if ((field ?? null) !== step.field) return null;
  return (
    <p className="field-error" role="alert">
      {step.message}
    </p>
  );
}

function useAuthForm() {
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<Step | null>(null);
  const run = async (fn: () => Promise<Step>) => {
    setBusy(true);
    try {
      const done = await fn();
      setStep(done);
      return done;
    } finally {
      setBusy(false);
    }
  };
  return { busy, step, run };
}

export function SignUpForm() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const { busy, step, run } = useAuthForm();
  const auth = authClient();
  if (!auth) return <Page eyebrow="Runout account" title="Make an account"><p className="muted">{OFF}</p></Page>;
  const sent = step?.ok === true;
  return (
    <Page eyebrow="Runout account" title="Make an account">
      {sent ? (
        <Said step={step} />
      ) : (
        <form
          className="card stack"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => signUp(auth.auth, { email, password, origin: window.location.origin }));
          }}
        >
          <label className="field">
            <span>Email</span>
            <input className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={step?.ok === false && step.field === "email"} />
          </label>
          <Said step={step} field="email" />
          <label className="field">
            <span>Password (at least {MIN_PASSWORD_LENGTH} characters)</span>
            <input className="input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={step?.ok === false && step.field === "password"} />
          </label>
          <Said step={step} field="password" />
          <Said step={step} field={null} />
          <p className="small muted">After you confirm your email, you&apos;ll choose the name people see and agree to the terms and privacy notice.</p>
          <button className="btn primary" type="submit" disabled={busy}>
            {busy ? "Sending" : "Make account"}
          </button>
        </form>
      )}
      <p className="small">
        Already have one? <Link href="/account/sign-in">Sign in</Link>
      </p>
    </Page>
  );
}

export function SignInForm() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [byLink, setByLink] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const router = useRouter();
  const { busy, step, run } = useAuthForm();
  useEffect(() => {
    const t = setTimeout(() => setDeleted(new URLSearchParams(window.location.search).get("deleted") === "1"), 0);
    return () => clearTimeout(t);
  }, []);
  const auth = authClient();
  if (!auth) return <Page eyebrow="Runout account" title="Sign in"><p className="muted">{OFF}</p></Page>;
  return (
    <Page eyebrow="Runout account" title="Sign in">
      {deleted && <p className="banner" role="status">Your account is deleted. Thanks for playing.</p>}
      <form
        className="card stack"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          const done = await run(() => (byLink ? sendMagicLink(auth.auth, { email, origin: window.location.origin }) : signIn(auth.auth, { email, password })));
          if (done.ok && !byLink) router.push(afterSignIn(new URLSearchParams(window.location.search).get("next")));
        }}
      >
        <label className="field">
          <span>Email</span>
          <input className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <Said step={step} field="email" />
        {!byLink && (
          <>
            <label className="field">
              <span>Password</span>
              <input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
            <Said step={step} field="password" />
          </>
        )}
        <Said step={step} field={null} />
        {byLink && <Said step={step} />}
        <button className="btn primary" type="submit" disabled={busy}>
          {busy ? "Working" : byLink ? "Email me a sign-in link" : "Sign in"}
        </button>
        <button type="button" className="link-btn" onClick={() => setByLink(!byLink)}>
          {byLink ? "Use my password instead" : "Email me a link instead"}
        </button>
      </form>
      <p className="small">
        <Link href="/account/forgot">Forgot your password?</Link> · <Link href="/account/sign-up">Make an account</Link>
      </p>
    </Page>
  );
}

export function ForgotForm() {
  const [email, setEmail] = useState("");
  const { busy, step, run } = useAuthForm();
  const auth = authClient();
  if (!auth) return <Page eyebrow="Runout account" title="Reset your password"><p className="muted">{OFF}</p></Page>;
  return (
    <Page eyebrow="Runout account" title="Reset your password">
      <form
        className="card stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => sendReset(auth.auth, { email, origin: window.location.origin }));
        }}
      >
        <label className="field">
          <span>Email</span>
          <input className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <Said step={step} field="email" />
        <Said step={step} field={null} />
        <Said step={step} />
        <button className="btn primary" type="submit" disabled={busy}>
          {busy ? "Sending" : "Email me a reset link"}
        </button>
      </form>
      <p className="small">
        <Link href="/account/sign-in">Back to sign in</Link>
      </p>
    </Page>
  );
}

export function ResetForm() {
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const { busy, step, run } = useAuthForm();
  const auth = authClient();
  if (!auth) return <Page eyebrow="Runout account" title="Choose a new password"><p className="muted">{OFF}</p></Page>;
  return (
    <Page eyebrow="Runout account" title="Choose a new password">
      {step?.ok ? (
        <>
          <Said step={step} />
          <Link className="btn primary" href="/account">
            Go to your account
          </Link>
        </>
      ) : (
        <form
          className="card stack"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => setNewPassword(auth.auth, { password, again }));
          }}
        >
          <label className="field">
            <span>New password (at least {MIN_PASSWORD_LENGTH} characters)</span>
            <input className="input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <label className="field">
            <span>Type it again</span>
            <input className="input" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
          </label>
          <Said step={step} field="password" />
          <Said step={step} field={null} />
          <button className="btn primary" type="submit" disabled={busy}>
            {busy ? "Saving" : "Save new password"}
          </button>
        </form>
      )}
    </Page>
  );
}

/** The first step after confirming an email: the name people see, and consent. Marketing starts unticked. */
function FinishProfile({ client, email, onDone }: { client: AccountClient; email: string; onDone: (a: AccountReply | null) => void }) {
  const [name, setName] = useState("");
  const [terms, setTerms] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [problem, setProblem] = useState<{ field: string | null; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="card stack"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        const checked = checkDisplayName(name);
        if (!checked.ok) return setProblem({ field: "displayName", message: checked.message });
        setBusy(true);
        const made = await client.create({ displayName: name, consents: { terms, privacy, marketing } });
        setBusy(false);
        if (!made.ok) return setProblem({ field: made.field, message: made.message });
        onDone(made.data.account);
      }}
    >
      <p className="small muted">Signed in as {email}.</p>
      <label className="field">
        <span>Your name, as people at the hall know you</span>
        <input className="input" autoComplete="name" autoCapitalize="words" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      {problem?.field === "displayName" && <p className="field-error" role="alert">{problem.message}</p>}
      <label className="check">
        <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} /> I agree to the <Link href="/terms">terms</Link>
      </label>
      <label className="check">
        <input type="checkbox" checked={privacy} onChange={(e) => setPrivacy(e.target.checked)} /> I&apos;ve read the <Link href="/privacy">privacy notice</Link>
      </label>
      <label className="check">
        <input type="checkbox" checked={marketing} onChange={(e) => setMarketing(e.target.checked)} /> Email me about new events and features (optional)
      </label>
      {problem && problem.field !== "displayName" && <p className="field-error" role="alert">{problem.message}</p>}
      <button className="btn primary" type="submit" disabled={busy}>
        {busy ? "Saving" : "Finish"}
      </button>
    </form>
  );
}

function Profile({ client, email, account, token, onChange }: { client: AccountClient; email: string; account: AccountReply; token: string; onChange: (a: AccountReply | null) => void }) {
  const [name, setName] = useState(account.displayName);
  const [note, setNote] = useState<string | null>(null);
  const [linkable, setLinkable] = useState<Linkable[]>([]);
  const [invited, setInvited] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const marketing = account.consents.find((c) => c.kind === "marketing")?.granted === true;

  useEffect(() => {
    const t = setTimeout(() => {
      try {
        setLinkable(linkableSignups(window.localStorage));
        setInvited(waitingInvite(window.localStorage, Date.now()) !== null);
      } catch {
        setLinkable([]);
      }
    }, 0);
    return () => clearTimeout(t);
  }, []);

  const act = async <T,>(fn: () => Promise<{ ok: true; data: T } | { ok: false; message: string }>, done: (data: T) => void) => {
    setBusy(true);
    setNote(null);
    const r = await fn();
    setBusy(false);
    if (!r.ok) return setNote(r.message);
    done(r.data);
  };

  const download = () =>
    act(client.exportData, (doc) => {
      const blob = new Blob([JSON.stringify(doc, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "runout-my-data.json";
      a.click();
      URL.revokeObjectURL(a.href);
      setNote("Your data is downloading as runout-my-data.json.");
    });

  const linkedNames = new Set(account.players.map((p) => p.name));
  const auth = authClient();
  return (
    <>
      {account.needsConsent && (
        <div className="card stack" role="alert">
          <p>The terms or privacy notice changed. Read them and agree to keep using your account.</p>
          <button className="btn primary" disabled={busy} onClick={() => act(async () => { const a = await client.setConsent("terms", true); return a.ok ? client.setConsent("privacy", true) : a; }, (d) => onChange(d.account))}>
            I agree to the new terms and privacy notice
          </button>
        </div>
      )}
      {note && <p className="banner" role="status">{note}</p>}
      <form
        className="card stack"
        onSubmit={(e) => {
          e.preventDefault();
          void act(() => client.rename(name), (d) => { onChange(d.account); setNote("Name saved."); });
        }}
      >
        <p className="small muted">Signed in as {email}.</p>
        <label className="field">
          <span>Your name</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <button className="btn" type="submit" disabled={busy || name === account.displayName}>
          Save name
        </button>
      </form>

      <section className="card stack" aria-labelledby="players-h">
        <h2 id="players-h" className="account-h2">Your player records</h2>
        {account.players.length === 0 ? (
          <p className="small muted">None linked yet. Link a sign-up you made on this device, or claim a night you played as a walk-in, to keep your history with your account.</p>
        ) : (
          <ul className="list">
            {account.players.map((p) => (
              <li key={p.playerId} className="person account-row">
                <span>{p.name}</span>
                <button className="btn small" disabled={busy} onClick={() => act(() => client.unlinkPlayer(p.playerId), (d) => onChange(d.account))}>
                  Unlink
                </button>
              </li>
            ))}
          </ul>
        )}
        {linkable.filter((l) => !linkedNames.has(l.name)).map((l) => (
          <div key={l.eventId} className="account-row">
            <span className="small">{l.eventName}: signed up as {l.name}</span>
            <button className="btn small" disabled={busy} onClick={() => act(() => client.linkPlayer(l.eventId, l.code), () => void client.get().then((g) => g.ok && onChange(g.data.account)))}>
              Link
            </button>
          </div>
        ))}
        <ClaimPastResults claim={client.claimPlayer} onLinked={() => void client.get().then((g) => g.ok && onChange(g.data.account))} />
        {account.players.length > 0 && (
          <Link href="/rankings/me">My rankings: your rating, matches and appeals</Link>
        )}
      </section>

      <DeviceAccess token={token} />

      <section className="card stack" aria-labelledby="venues-h">
        <h2 id="venues-h" className="account-h2">Venues</h2>
        {invited && (
          <p className="banner" role="status">
            A venue invited you to its staff. <Link href="/venue-invite">See the invite</Link>
          </p>
        )}
        <Link href="/account/venues">Your venues and their staff</Link>
        <Link href="/memberships">Your venue memberships</Link>
      </section>

      {adminLinks(account.roles).length > 0 && (
        <section className="card stack" aria-labelledby="admin-h">
          <h2 id="admin-h" className="account-h2">Runout admin</h2>
          {adminLinks(account.roles).map((l) => (
            <Link key={l.href} href={l.href}>
              {l.label}
            </Link>
          ))}
        </section>
      )}

      <section className="card stack" aria-labelledby="privacy-h">
        <h2 id="privacy-h" className="account-h2">Privacy</h2>
        <label className="check">
          <input type="checkbox" checked={marketing} disabled={busy} onChange={(e) => act(() => client.setConsent("marketing", e.target.checked), (d) => onChange(d.account))} /> Email me about new events and features
        </label>
        <button className="btn" disabled={busy} onClick={download}>
          Download my data
        </button>
        <p className="small muted">
          What we keep and why: <Link href="/privacy">privacy notice</Link>.
        </p>
      </section>

      <SignInEmail client={client} userId={account.userId} />

      <section className="card stack" aria-labelledby="session-h">
        <h2 id="session-h" className="account-h2">Signing in</h2>
        <div className="btn-row">
          <button className="btn" disabled={busy || !auth} onClick={() => auth && void signOut(auth.auth).then(() => router.push("/account/sign-in"))}>
            Sign out
          </button>
          <button className="btn" disabled={busy || !auth} onClick={() => auth && void signOut(auth.auth, true).then(() => router.push("/account/sign-in"))}>
            Sign out everywhere
          </button>
        </div>
        <Link className="small" href="/account/forgot">
          Change your password
        </Link>
      </section>

      <section className="card stack" aria-labelledby="delete-h">
        <h2 id="delete-h" className="account-h2">Delete your account</h2>
        <p className="small muted">
          This removes your account, your sign-in and your consent history now. Sign-ups you made stay with their events, unlinked, so directors keep their results. Venue memberships you pay for stop now, and the time already paid isn&apos;t refunded. It can&apos;t be undone.
        </p>
        <label className="field">
          <span>Type &quot;{DELETE_CONFIRMATION}&quot; to confirm</span>
          <input className="input" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </label>
        <button
          className="btn danger"
          disabled={busy || confirm.trim().toLowerCase() !== DELETE_CONFIRMATION}
          onClick={() =>
            act(() => client.remove(confirm), async () => {
              if (auth) await signOut(auth.auth);
              router.push("/account/sign-in?deleted=1");
            })
          }
        >
          Delete my account
        </button>
      </section>
    </>
  );
}

export function AccountHome() {
  const { state, reload, show } = useAccount();
  switch (state.kind) {
    case "off":
      return <Page eyebrow="Runout account" title="Your account"><p className="muted">{OFF}</p></Page>;
    case "loading":
      return <Page eyebrow="Runout account" title="Your account"><p className="empty">Loading</p></Page>;
    case "signed-out":
      return (
        <Page eyebrow="Runout account" title="Your account">
          <div className="card stack">
            <p>Sign in to keep your sign-ups and results in one place, on any phone.</p>
            <Link className="btn primary" href="/account/sign-in">Sign in</Link>
            <Link className="btn" href="/account/sign-up">Make an account</Link>
          </div>
        </Page>
      );
    case "error":
      return (
        <Page eyebrow="Runout account" title="Your account">
          <p className="banner" role="alert">{state.message}</p>
          <button className="btn" onClick={() => void reload()}>Try again</button>
        </Page>
      );
    case "new":
      return (
        <Page eyebrow="Almost done" title="Finish your account">
          <FinishProfile client={state.client} email={state.email} onDone={show} />
        </Page>
      );
    case "ready":
      return (
        <Page eyebrow="Runout account" title={state.account.displayName}>
          <Profile client={state.client} email={state.email} account={state.account} token={state.token} onChange={show} />
        </Page>
      );
  }
}
