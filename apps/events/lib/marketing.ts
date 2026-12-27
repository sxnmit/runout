// The account page's marketing box: a yes sends the version of the words the box showed
// (@runout/api/account-consent marketingChange, shared with the phone), so the server records
// exactly the words ticked (decision 0033 D-A12); a no sends none and always works.

import type { AccountClient } from "@runout/api/account-client";
import { marketingChange } from "@runout/api/account-consent";

export function sendMarketing(client: Pick<AccountClient, "setConsent">, granted: boolean) {
  const change = marketingChange(granted);
  return change.granted ? client.setConsent("marketing", true, change.version) : client.setConsent("marketing", false);
}
