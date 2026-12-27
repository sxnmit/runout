// Me > My memberships > Member pass (/me/pass?id=): one membership shown big, to show at the
// hall's counter. The words and rules are shared with the web (@runout/domain/member-check):
// the hall, the person's name as the hall's member list shows it, the plan, the same status
// line staff see, and how current it is. The list read is the one My memberships uses
// (GET /api/v1/memberships/me); nothing else is sent. Pure: app/me/pass.tsx lays it out.
import { memberPass, passCheck, type MemberPass, type PassCheck } from "@runout/domain/member-check";
import type { ListState } from "./memberships.ts";

export type PassScreen =
  | { kind: "loading" }
  | { kind: "off"; message: string }
  | { kind: "signed-out" }
  /** Nothing loaded and Runout didn't answer: staff can still look the member up by name. */
  | { kind: "unreachable"; message: string }
  /** No membership with this id in the person's own list (another account's, removed, or a bad link). */
  | { kind: "missing" }
  | { kind: "pass"; pass: MemberPass; check: PassCheck; stale: string | null };

export const UNREACHABLE_WORDS = "Couldn't reach Runout to check your membership. Staff can still find you by name in the hall's member list.";

/** What the pass screen shows for this list, membership id and clock. */
export function passScreen(list: ListState, id: string, now: number): PassScreen {
  if (list.kind === "loading") return { kind: "loading" };
  if (list.kind === "off") return { kind: "off", message: list.message };
  if (list.kind === "signed-out") return { kind: "signed-out" };
  if (list.kind === "offline" || list.kind === "error") return { kind: "unreachable", message: UNREACHABLE_WORDS };
  const m = list.rows.find((r) => r.id === id);
  if (!m) return { kind: "missing" };
  // A pass is only as current as Runout's last answer: a reread that got no answer keeps the old
  // time, so after PASS_FRESH_MS the pass asks to check again.
  return { kind: "pass", pass: memberPass(m, list.holder ?? null, now), check: passCheck(list.checkedAt ?? null, now), stale: list.stale };
}
