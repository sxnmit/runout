// What a player's membership row shows and offers (components/memberships.tsx,
// MyRow), from the membership and the time. The server's rules decide; this
// only keeps the screen from offering what the server would refuse or, worse,
// calling a membership ended while Stripe still tries to charge for it.

import { cancelsNow, isMember, type Membership } from "@runout/domain/membership";

export type RowView = {
  /** The status words. */
  label: string;
  /** Still a member now (member pricing). */
  live: boolean;
  /** "atPeriodEnd": stops when the paid period ends. "now": a failed renewal past its period ends at once. null: no cancel. */
  cancel: "atPeriodEnd" | "now" | null;
  resume: boolean;
  remove: boolean;
};

export function rowView(m: Membership, now: number, words: Record<Membership["status"], string>): RowView {
  const live = isMember(m, now);
  // A failed renewal past its period is not ended: Stripe keeps retrying until it is cancelled.
  const overdue = cancelsNow(m, now);
  const label = live || overdue || m.status === "pending" ? words[m.status] : words.cancelled;
  const cancel = overdue ? "now" : live && m.status !== "cancelling" ? "atPeriodEnd" : null;
  return { label, live, cancel, resume: live && m.status === "cancelling", remove: !live && !overdue };
}
