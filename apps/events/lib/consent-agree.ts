// The web account page's agree step when the terms or the privacy notice changed. It sends one
// PUT /api/v1/account/consents/<kind> { granted: true, version } for each document the banner
// shows (@runout/api/account-consent, shared with the phone), terms first, the next only when the
// one before worked. `version` is the one the banner showed, so the server records exactly that, or
// refuses with nothing written when a newer one deployed while the banner was up; then this reads
// the account again so the banner shows the new version.

import type { AccountClient } from "@runout/api/account-client";
import type { AccountReply } from "@runout/api/account-contract";
import { consentAsks, consentThanks, isConsentChanged } from "@runout/api/account-consent";

/** account: what the page shows next (undefined: leave it as it is). note: the status line's words. */
export type AgreeOutcome = { account: AccountReply | null | undefined; note: string };

export const STILL_ASKED = "Runout still needs your agreement to the newest version. Read the terms and privacy notice again, then agree.";

export async function agreeOnWeb(client: Pick<AccountClient, "setConsent" | "get">, account: AccountReply): Promise<AgreeOutcome> {
  const asks = consentAsks(account);
  let shown: AccountReply | null | undefined = undefined;
  for (const ask of asks) {
    const r = await client.setConsent(ask.kind, true, ask.version);
    if (!r.ok) {
      if (!isConsentChanged(r)) return { account: shown, note: r.message };
      const fresh = await client.get();
      return { account: fresh.ok ? fresh.data.account : shown, note: r.message };
    }
    shown = r.data.account;
  }
  if (shown === undefined) return { account: undefined, note: "" };
  return { account: shown, note: shown && !shown.needsConsent ? consentThanks(asks) : STILL_ASKED };
}
