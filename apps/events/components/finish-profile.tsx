"use client";

// The first step after confirming an email: the name people see, and consent. Marketing starts
// unticked. Each box shows the version of its document the person is agreeing to, and Finish sends
// those versions (lib/finish-profile.ts); a version that changed meanwhile is refused by the server
// and the form then shows the new one, its box unticked to tick again.

import Link from "next/link";
import { useRef, useState } from "react";
import { checkDisplayName } from "@runout/domain/accounts";
import type { AccountClient } from "@runout/api/account-client";
import type { AccountReply } from "@runout/api/account-contract";
import { marketingLabel, signupShown, signupVersionLines, type SignupShown } from "@runout/api/account-consent";
import { finishOnWeb } from "@/lib/finish-profile";

type Props = {
  client: Pick<AccountClient, "create" | "get">;
  email: string;
  /** The server's current versions (GetAccountReply's `versions`): what the form shows and sends. */
  versions: SignupShown;
  onDone: (a: AccountReply | null) => void;
};

export function FinishProfile({ client, email, versions, onDone }: Props) {
  const [name, setName] = useState("");
  const [terms, setTerms] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [shown, setShown] = useState<SignupShown>(() => signupShown(versions));
  const [problem, setProblem] = useState<{ field: string | null; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // A closure guard, not busy: two fast clicks land before a re-render, and the second must send nothing.
  const running = useRef(false);
  const [termsLine, privacyLine] = signupVersionLines(shown);
  return (
    <form
      className="card stack"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        if (running.current) return;
        const checked = checkDisplayName(name);
        if (!checked.ok) return setProblem({ field: "displayName", message: checked.message });
        running.current = true;
        setBusy(true);
        try {
          const r = await finishOnWeb(client, { displayName: name, terms, privacy, marketing, shown });
          if (r.kind === "done") return onDone(r.account);
          if (r.kind === "changed") {
            setShown(r.shown);
            setTerms(r.terms);
            setPrivacy(r.privacy);
            setMarketing(r.marketing);
            return setProblem({ field: null, message: r.message });
          }
          setProblem({ field: r.field, message: r.message });
        } finally {
          running.current = false;
          setBusy(false);
        }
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
      <p className="small muted">{termsLine}</p>
      <label className="check">
        <input type="checkbox" checked={privacy} onChange={(e) => setPrivacy(e.target.checked)} /> I&apos;ve read the <Link href="/privacy">privacy notice</Link>
      </label>
      <p className="small muted">{privacyLine}</p>
      <label className="check">
        <input type="checkbox" checked={marketing} onChange={(e) => setMarketing(e.target.checked)} /> {marketingLabel(true)}
      </label>
      {problem && problem.field !== "displayName" && <p className="field-error" role="alert">{problem.message}</p>}
      <button className="btn primary" type="submit" disabled={busy}>
        {busy ? "Saving" : "Finish"}
      </button>
    </form>
  );
}
