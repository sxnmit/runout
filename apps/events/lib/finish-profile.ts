// The web's finish-your-account step: the name people see and the person's own ticks, sent with the
// versions of the terms and the privacy notice the form showed (the server's `versions`), and on a
// marketing yes the version of the marketing words the form drew. The server
// records them only while they are current; when a new version deployed while the form was open it
// refuses with nothing written, and this reads the versions again so the form shows the new ones,
// with the changed document's box unticked. Same rule and calls as the phone (apps/mobile/lib/account.ts).

import type { AccountClient } from "@runout/api/account-client";
import type { AccountReply } from "@runout/api/account-contract";
import { afterSignupChange, isSignupVersionChanged, signupShown, signupVersions, type SignupShown } from "@runout/api/account-consent";

export type FinishInput = { displayName: string; terms: boolean; privacy: boolean; marketing: boolean; shown: SignupShown };

export type FinishOutcome =
  /** Made (or made already, by another tab): show the account. */
  | { kind: "done"; account: AccountReply | null }
  /** A version changed while the form was open: show these versions and ticks, and the message. */
  | { kind: "changed"; message: string; shown: SignupShown; terms: boolean; privacy: boolean; marketing: boolean }
  | { kind: "problem"; field: string | null; message: string };

export async function finishOnWeb(client: Pick<AccountClient, "create" | "get">, input: FinishInput): Promise<FinishOutcome> {
  const made = await client.create({
    displayName: input.displayName,
    consents: { terms: input.terms, privacy: input.privacy, marketing: input.marketing },
    // A marketing yes also names the version of the box's words (D-A12).
    versions: signupVersions(input.shown, input.marketing),
  });
  if (made.ok) return { kind: "done", account: made.data.account };
  if (!isSignupVersionChanged(made)) return { kind: "problem", field: made.field, message: made.message };
  const fresh = await client.get();
  if (!fresh.ok) return { kind: "problem", field: null, message: fresh.message };
  if (fresh.data.account) return { kind: "done", account: fresh.data.account };
  return { kind: "changed", message: made.message, ...afterSignupChange(input, input.shown, signupShown(fresh.data.versions), fresh.data.versions.marketing) };
}
