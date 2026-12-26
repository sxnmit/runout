"use client";

// The hall member list download on the staff memberships page
// (components/memberships.tsx, Members): one button that asks the server for
// the members shown (the same status filter) as a CSV file and saves it on this
// device. Owners and managers only: the server refuses plain staff in its own
// words, which show here. Nothing is kept on the page.

import { useRef, useState } from "react";
import type { MembershipStatus } from "@runout/domain/membership";
import type { MembershipClient } from "@runout/api/membership-client";
import { saveTextFile } from "@/lib/download";

/**
 * Download the members shown (the same filter) as a CSV file. Owners and
 * managers only: the server refuses plain staff with its own words. Nothing is
 * kept on the page; the file goes straight to this device.
 */
export function MembersDownload({
  venueId,
  client,
  status,
  empty,
  onSay,
  onFail,
}: {
  venueId: string;
  client: Pick<MembershipClient, "exportMembers">;
  status: MembershipStatus | "";
  empty: boolean;
  onSay: (text: string) => void;
  onFail: (text: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  // Set at once on a press, before the next draw, so a double click sends one request.
  const sending = useRef(false);
  return (
    <div className="memberships-download">
      <p className="muted">
        Owners and managers can download these members as a spreadsheet (CSV): name, plan, status and dates, no emails or phone numbers.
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
