"use client";

// The account page's "Delete your account" card (decision 0053). Before the
// button it reads what the delete waits on (GET /api/v1/account/deletion):
// while the person is a venue account's only owner the card lists each one
// with the way through (make someone an owner on its staff page, or delete a
// venue account that keeps nothing) and the button stays off. The server
// refuses the delete anyway (422) and the card then reads the list again.

import Link from "next/link";
import { useEffect, useState } from "react";
import { DELETE_CONFIRMATION } from "@runout/domain/accounts";
import type { AccountClient } from "@runout/api/account-client";
import { deleteGate, mayDelete, recheckAfter, type DeleteGate } from "@runout/api/account-delete";
import type { DeletionCheckReply } from "@runout/api/account-contract";
import type { AccountCall } from "@runout/api/account-client";

export function DeleteAccount({ client, onDeleted }: { client: AccountClient; onDeleted: () => Promise<void> }) {
  const [answer, setAnswer] = useState<AccountCall<DeletionCheckReply> | null>(null);
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void client.deletionCheck().then((a) => live && setAnswer(a));
    return () => {
      live = false;
    };
  }, [client]);

  const gate: DeleteGate = deleteGate(answer);
  const typed = confirm.trim().toLowerCase() === DELETE_CONFIRMATION;

  const remove = async () => {
    setBusy(true);
    setProblem(null);
    const r = await client.remove(confirm);
    if (r.ok) return onDeleted();
    setBusy(false);
    setProblem(r.message);
    if (recheckAfter(r)) setAnswer(await client.deletionCheck());
  };

  return (
    <section className="card stack" aria-labelledby="delete-h">
      <h2 id="delete-h" className="account-h2">Delete your account</h2>
      <p className="small muted">
        This removes your account, your sign-in and your consent history now. Sign-ups you made stay with their events, unlinked, so directors keep their results. Venue memberships you pay for stop now, and the time already paid isn&apos;t refunded. It can&apos;t be undone.
      </p>
      {gate.kind === "waits" && (
        <div className="stack account-waits" role="group" aria-labelledby="delete-waits-h">
          <h3 id="delete-waits-h" className="account-h3">{gate.heading}</h3>
          <ul className="list">
            {gate.halls.map((h) => (
              <li key={h.venueId} className="stack">
                <span className="small">{h.advice}</span>
                <span className="btn-row">
                  <Link className="btn small" href={`/account/venues/${h.venueId}`}>
                    {h.removable ? `Hand on or delete ${h.name}` : `Hand on ${h.name}`}
                  </Link>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {gate.kind === "unknown" && <p className="small muted">{gate.message}</p>}
      {problem && (
        <p className="banner" role="alert">
          {problem}
        </p>
      )}
      <label className="field">
        <span>Type &quot;{DELETE_CONFIRMATION}&quot; to confirm</span>
        <input className="input" value={confirm} disabled={!mayDelete(gate)} onChange={(e) => setConfirm(e.target.value)} />
      </label>
      <button className="btn danger" disabled={busy || !typed || !mayDelete(gate)} onClick={() => void remove()}>
        {gate.kind === "checking" ? "Checking your venues" : "Delete my account"}
      </button>
    </section>
  );
}
