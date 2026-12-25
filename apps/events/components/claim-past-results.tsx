"use client";

// The player's side of claiming past results (decision 0046), on the account
// page under "Your player records". Played as a walk-in? The event's director
// shows a one-time code in person; typing it here links that night's record,
// with its results and rating, to this account. Nothing is matched by name,
// phone or email, and a code that can't be one is never sent (it would only
// use up a try).

import { useState } from "react";
import { CLAIM_INTRO, claimAlready, claimLinked, normalizeClaimCode } from "@runout/domain/claims";
import type { AccountCall } from "@runout/api/account-client";
import type { ClaimPlayerReply } from "@runout/api/account-contract";
import "@/app/claims.css";

export const NOT_A_CODE = "A claim code is 8 letters and numbers, like ABCD-EFGH.";

export function ClaimPastResults({ claim, onLinked }: { claim: (code: string) => Promise<AccountCall<ClaimPlayerReply>>; onLinked: () => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const send = async () => {
    setDone(null);
    setProblem(null);
    if (!normalizeClaimCode(code)) return setProblem(NOT_A_CODE);
    setBusy(true);
    const r = await claim(code);
    setBusy(false);
    if (!r.ok) return setProblem(r.message);
    setCode("");
    setDone(r.data.already ? claimAlready(r.data.name) : claimLinked(r.data.name));
    onLinked();
  };

  return (
    <form
      className="stack claim-form"
      aria-labelledby="claim-h"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) void send();
      }}
    >
      <h3 id="claim-h" className="claim-h3">
        Claim past results
      </h3>
      <p className="small muted">{CLAIM_INTRO}</p>
      <label className="field">
        <span>Claim code</span>
        <input
          className="input claim-input"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="ABCD-EFGH"
          autoComplete="one-time-code"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={12}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? "claim-problem" : undefined}
        />
      </label>
      <button className="btn primary" type="submit" disabled={busy || code.trim() === ""}>
        {busy ? "Claiming…" : "Claim"}
      </button>
      {problem && (
        <p id="claim-problem" className="small claim-problem" role="alert">
          {problem}
        </p>
      )}
      {done && (
        <p className="banner" role="status">
          {done}
        </p>
      )}
    </form>
  );
}
