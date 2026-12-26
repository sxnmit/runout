"use client";

// An admin's undo of a wrong account link, on its audit entry (/admin/audit,
// decision 0046). Kept in its own file so tests can press its real buttons.

import { useState } from "react";
import type { AccountClient } from "@runout/api/account-client";
import { ADMIN_LINK_GONE, ADMIN_LINK_REMOVED } from "@runout/domain/claims";
import { REMOVE_LINK_QUESTION } from "@/lib/admin/audit";

/**
 * An admin's undo of a wrong link on its audit entry (decision 0046): the first
 * tap only asks, the second removes it. The server checks the admin role again.
 */
export function RemoveLink({ client, link }: { client: Pick<AccountClient, "adminUnlinkPlayer">; link: { userId: string; playerId: string } }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  if (said) return <p className="small" role="status">{said}</p>;
  if (!asking) {
    return (
      <button className="btn small" type="button" onClick={() => setAsking(true)}>
        Remove link
      </button>
    );
  }
  return (
    <div className="stack" role="alertdialog" aria-label="Remove the link?">
      <p className="small">{REMOVE_LINK_QUESTION}</p>
      <div className="btn-row">
        <button
          className="btn small danger"
          type="button"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void client.adminUnlinkPlayer(link.userId, link.playerId).then((r) => {
              setBusy(false);
              setSaid(r.ok ? ADMIN_LINK_REMOVED : r.code === "not-found" ? ADMIN_LINK_GONE : r.message);
            });
          }}
        >
          Yes, remove it
        </button>
        <button className="btn small" type="button" disabled={busy} onClick={() => setAsking(false)}>
          Keep it
        </button>
      </div>
    </div>
  );
}
