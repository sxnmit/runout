"use client";

// The hall member list download on the staff memberships page
// (components/memberships.tsx, Members): one button that asks the server for
// the members shown (the same status filter) as a CSV file and saves it on this
// device. Owners and managers only: the button reads the caller's role at this
// hall (GET /api/v1/venues, the same read the venues page uses) and shows only
// for an owner or a manager, so plain staff never see a button that can only
// refuse them. The server still refuses plain staff in its own words (shown
// here if it ever answers that). Nothing is kept on the page.

import { useEffect, useRef, useState } from "react";
import type { MembershipStatus } from "@runout/domain/membership";
import type { VenueRole } from "@runout/domain/venue-access";
import type { MembershipClient } from "@runout/api/membership-client";
import { venueStaffClient } from "@runout/api/venue-staff-client";
import { saveTextFile } from "@/lib/download";

/** Who may download the member list: the hall's owner or a manager (the server's rule, 0051 D-MX01). Unknown is no. */
export const canDownloadMembers = (role: VenueRole | null): boolean => role === "owner" || role === "manager";

/**
 * The caller's role at this hall, read again when the account or hall changes,
 * or null while it is being read, when the read fails or when they aren't on
 * its staff. A role read for another account or hall is never used.
 */
function useVenueRole(token: string, venueId: string): VenueRole | null {
  const key = `${venueId}\n${token}`;
  const [seen, setSeen] = useState<{ key: string; role: VenueRole | null } | null>(null);
  useEffect(() => {
    let live = true;
    void venueStaffClient(token)
      .myVenues()
      .then((r) => {
        if (live) setSeen({ key, role: r.ok ? (r.data.venues.find((v) => v.venueId === venueId)?.role ?? null) : null });
      });
    return () => {
      live = false;
    };
  }, [key, token, venueId]);
  return seen?.key === key ? seen.role : null;
}

/**
 * Download the members shown (the same filter) as a CSV file. Shown to owners
 * and managers only; the server refuses plain staff too. Nothing is kept on the
 * page; the file goes straight to this device.
 */
export function MembersDownload({
  venueId,
  token,
  client,
  status,
  empty,
  onSay,
  onFail,
}: {
  venueId: string;
  /** The signed-in account's token, for reading its role at this hall. */
  token: string;
  client: Pick<MembershipClient, "exportMembers">;
  status: MembershipStatus | "";
  empty: boolean;
  onSay: (text: string) => void;
  onFail: (text: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  // Set at once on a press, before the next draw, so a double click sends one request.
  const sending = useRef(false);
  const role = useVenueRole(token, venueId);
  if (!canDownloadMembers(role)) return null;
  return (
    <div className="memberships-download">
      <p className="muted">
        Download these members as a spreadsheet (CSV): name, plan, status, paid-through and end dates, no emails or phone numbers.
        Keep the file private and delete it when you no longer need it.
      </p>
      <button
        className="btn"
        disabled={busy || empty}
        onClick={async () => {
          if (sending.current) return;
          sending.current = true;
          setBusy(true);
          try {
            const r = await client.exportMembers(venueId, status || undefined);
            if (!r.ok) return onFail(r.message);
            saveTextFile(r.data.fileName, r.data.csv);
            onSay(`Downloaded ${r.data.rows === 1 ? "1 member" : `${r.data.rows} members`} as ${r.data.fileName}.`);
          } finally {
            sending.current = false;
            setBusy(false);
          }
        }}
      >
        {busy ? "Downloading" : "Download list (CSV)"}
      </button>
    </div>
  );
}
