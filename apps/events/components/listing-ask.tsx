"use client";

// The question "Show you on public rankings?" at the moments a player would decide (audit Dec 27,
// item 3): two plain buttons, nothing chosen for them, nothing sent until one is pressed. The rule
// for when it shows and what an answer sends is @runout/api/listing-ask, shared with the phone.
// Recorded as My rankings records it (PATCH /rankings/me); changed later there.

import Link from "next/link";
import { useEffect, useState } from "react";
import { profileFromServer, setPublicOnServer } from "@runout/api/rankings-client";
import { answerListing, askedStoreOver, LISTING_ASK, listingLead, shouldAskListing, type ListingDeps, type ListingMoment, type ListingWho } from "@runout/api/listing-ask";
import { tokenNow } from "@/lib/account-token";

/** The browser's own deps: the newest sign-in token for each call, and this browser's storage for the mark. */
export function browserListingDeps(): ListingDeps {
  return {
    async readProfile(playerId) {
      const r = await profileFromServer(playerId, { token: tokenNow() });
      return r.ok ? { ok: true, public: r.data.public, mine: r.data.mine } : { ok: false };
    },
    async setPublic(isPublic) {
      const r = await setPublicOnServer(isPublic, { token: tokenNow() });
      return r.ok ? { ok: true } : { ok: false, message: r.message };
    },
    asked: askedStoreOver({
      get: async (key) => globalThis.localStorage?.getItem(key) ?? null,
      set: async (key, value) => void globalThis.localStorage?.setItem(key, value),
    }),
  };
}

type Shown = { who: string; kind: "ask" } | { who: string; kind: "done"; line: string };

export function ListingAsk({ who, moment, deps }: { who: ListingWho; moment: ListingMoment; deps?: ListingDeps }) {
  const [made] = useState(() => deps ?? browserListingDeps());
  // Filed under who it was worked out for, so another account signing in never sees this one's ask.
  const key = `${who.userId ?? ""}:${who.playerId ?? ""}`;
  const [shown, setShown] = useState<Shown | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void shouldAskListing(who, made).then((ask) => {
      if (live && ask) setShown({ who: key, kind: "ask" });
    });
    return () => {
      live = false;
    };
    // who's fields are what the key is made of.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, made]);

  const mine = shown && shown.who === key ? shown : null;
  if (!mine || !who.userId) return null;
  const userId = who.userId;

  if (mine.kind === "done") {
    return (
      <p className="small muted" role="status">
        {mine.line} <Link href="/rankings/me">My rankings</Link>
      </p>
    );
  }

  const answer = async (isPublic: boolean) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const r = await answerListing(userId, isPublic, made);
    setBusy(false);
    if (!r.ok) return setProblem(r.message);
    setShown({ who: key, kind: "done", line: r.line });
  };

  return (
    <section className="card stack listing-ask" aria-labelledby={`listing-ask-${moment}`} style={{ gap: 8 }}>
      <span className="small muted">{listingLead(moment)}</span>
      <strong id={`listing-ask-${moment}`}>{LISTING_ASK.title}</strong>
      <span className="small">{LISTING_ASK.body}</span>
      <div className="grid-2">
        <button type="button" className="btn primary" disabled={busy} onClick={() => void answer(true)}>
          {LISTING_ASK.yes}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => void answer(false)}>
          {LISTING_ASK.no}
        </button>
      </div>
      <span className="small muted">{LISTING_ASK.change}</span>
      {problem && (
        <p className="field-error" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}
