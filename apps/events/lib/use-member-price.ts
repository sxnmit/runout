"use client";

// The member price for this event's entry, for the sign-up page: asks the
// memberships routes once (with the signed-in user's token, if any) and
// answers the line to show, or null. Signed out, accounts off, an event at no
// venue, or any failure: null, and the page shows the entry as before.

import { useEffect, useState } from "react";
import { membershipClient } from "@runout/api/membership-client";
import { accessToken, authClient } from "./auth.ts";
import { entryCents, memberPriceLine } from "./event-venue.ts";

export function useMemberPrice(eventId: string, entryFee: unknown): string | null {
  const [line, setLine] = useState<string | null>(null);
  const full = entryCents(entryFee);
  useEffect(() => {
    let live = true;
    const auth = authClient();
    if (!auth || full === null || full === 0) return;
    void (async () => {
      const token = await accessToken(auth.auth);
      if (!token) return;
      const r = await membershipClient(token).eventPrice(eventId, full);
      if (live) setLine(r.ok ? memberPriceLine(r.data, full) : null);
    })();
    return () => {
      live = false;
    };
  }, [eventId, full]);
  return line;
}
