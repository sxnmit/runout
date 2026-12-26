"use client";

// The account page's banner when the terms or the privacy notice changed: what changed, the version
// of each, links to read them, and one agree button that names only what it agrees to. The tap
// sends the version shown (lib/consent-agree.ts); a newer version deployed meanwhile is refused by
// the server and the banner then shows the new one. Shown only while the server says needsConsent.

import { useRef, useState } from "react";
import type { AccountClient } from "@runout/api/account-client";
import type { AccountReply } from "@runout/api/account-contract";
import { consentAsks, consentButton, consentHeading, consentVersionLines } from "@runout/api/account-consent";
import { agreeOnWeb } from "@/lib/consent-agree";

type Props = {
  client: Pick<AccountClient, "setConsent" | "get">;
  account: AccountReply;
  onChange: (a: AccountReply | null) => void;
  /** The page's status line. */
  say: (note: string | null) => void;
};

export function ConsentBanner({ client, account, onChange, say }: Props) {
  const [busy, setBusy] = useState(false);
  // A closure guard, not busy: two fast clicks land before a re-render, and the second must send nothing.
  const running = useRef(false);
  const asks = consentAsks(account);
  if (asks.length === 0) return null;
  const agree = async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    say(null);
    try {
      const r = await agreeOnWeb(client, account);
      if (r.account !== undefined) onChange(r.account);
      if (r.note) say(r.note);
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return (
    <div className="card stack" role="alert">
      <p>
        <strong>{consentHeading(asks)}.</strong> Read them and agree to keep using your account.
      </p>
      {consentVersionLines(asks).map((line) => (
        <p key={line} className="small muted">
          {line}
        </p>
      ))}
      <p className="small">
        {asks.some((a) => a.kind === "terms") && (
          <a href="/terms" target="_blank" rel="noreferrer">
            Read the terms
          </a>
        )}
        {asks.length === 2 && " · "}
        {asks.some((a) => a.kind === "privacy") && (
          <a href="/privacy" target="_blank" rel="noreferrer">
            Read the privacy notice
          </a>
        )}
      </p>
      <button className="btn primary" disabled={busy} onClick={() => void agree()}>
        {consentButton(asks)}
      </button>
    </div>
  );
}
