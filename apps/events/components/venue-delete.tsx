"use client";

// A venue account's own delete, on its staff page, for owners (decision
// 0053): type the venue's name, and the server deletes it only while it keeps
// nothing a delete would lose (memberships, results, table records); otherwise
// it says so and the owner hands the venue on instead. The way through for an
// only owner who wants to delete their Runout account.

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { VENUE_DELETE_WORDS, isVenueDeleteConfirmation } from "@runout/domain/venue-close";
import { venueStaffClient } from "@runout/api/venue-staff-client";

export function DeleteVenue({ token, venueId }: { token: string; venueId: string }) {
  const [name, setName] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    let live = true;
    void venueStaffClient(token)
      .myVenues()
      .then((r) => {
        if (!live || !r.ok) return;
        const mine = r.data.venues.find((v) => v.venueId === venueId);
        setName(mine && mine.role === "owner" ? mine.name : null);
      });
    return () => {
      live = false;
    };
  }, [token, venueId]);

  if (name === null) return null;
  const remove = async () => {
    setBusy(true);
    setProblem(null);
    const r = await venueStaffClient(token).deleteVenue(venueId, typed);
    setBusy(false);
    if (!r.ok) return setProblem(r.message);
    router.push(`/account/venues?deleted=${encodeURIComponent(name)}`);
  };
  return (
    <section className="card stack" aria-labelledby="venue-delete-h">
      <h2 id="venue-delete-h" className="account-h2">{VENUE_DELETE_WORDS.heading}</h2>
      <p className="small muted">{VENUE_DELETE_WORDS.body}</p>
      {problem && (
        <p className="banner" role="alert">
          {problem}
        </p>
      )}
      <label className="field">
        <span>{VENUE_DELETE_WORDS.confirm(name)}</span>
        <input className="input" value={typed} onChange={(e) => setTyped(e.target.value)} />
      </label>
      <button className="btn danger" type="button" disabled={busy || !isVenueDeleteConfirmation(typed, name)} onClick={() => void remove()}>
        {VENUE_DELETE_WORDS.button}
      </button>
    </section>
  );
}
