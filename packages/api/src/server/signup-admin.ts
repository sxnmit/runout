// The director's side of sign-ups (logic migration slice 4): the list with
// contact details, opening and closing sign-ups with the cap, and confirm,
// waitlist or remove, each followed by promotion from the waiting list. The
// key is checked before anything is locked or read (require_director); every
// change runs in one transaction with the event's sign-up settings row locked,
// the same lock the public sign-up takes, so a removal racing incoming
// sign-ups never gives a spot twice. No HTTP here (handle.ts) and no rule here
// (packages/domain/src/signup.ts: settingsRefusal, toPromote).

import { sameKey, type DirectorKey } from "@runout/domain/access";
import { NO_SUCH_SIGNUP, settingsRefusal, toPromote, type RegistrationStatus } from "@runout/domain/signup";
import type { Store } from "@runout/db/server";
import type { SignupAdminReply, SignupSettingsBody, SignupSettingsReply } from "../contract.ts";
import { hashKey, WRONG_KEY } from "./save-event.ts";
import { raisedByDatabase } from "./save-event.ts";
import { CANCELLED_SIGNUP, summaryOf } from "./signup.ts";

type WrongKey = { ok: false; code: "wrong-key"; message: string };
const wrongKey: WrongKey = { ok: false, code: "wrong-key", message: WRONG_KEY };

/** The key check the store runs before anything else is read: an unknown event and a wrong key get the same answer, as require_director gives. */
const keyCheck = (key: DirectorKey) => {
  const presented = hashKey(key);
  return (keyHash: string | null) => keyHash !== null && sameKey(keyHash, presented);
};

export type SignupListOutcome = { ok: true; reply: SignupAdminReply } | WrongKey;

/** The director's list of sign-ups, with phones and emails (load_registrations). */
export async function loadSignups(store: Store, input: { id: string; key: DirectorKey }): Promise<SignupListOutcome> {
  const list = await store.loadSignups(input.id, keyCheck(input.key));
  if (list === null || list === "refused") return wrongKey;
  return { ok: true, reply: list };
}

export type SettingsOutcome = { ok: true; reply: SignupSettingsReply } | WrongKey | { ok: false; code: "refused"; message: string };

/**
 * Opens or closes sign-ups and sets the cap (set_signup), then lets people
 * off the waiting list if the cap went up. Answers the public summary after
 * the change, as set_signup did.
 */
export async function setSignupSettings(store: Store, input: { id: string; key: DirectorKey; settings: SignupSettingsBody }): Promise<SettingsOutcome> {
  const { open, cap } = input.settings;
  const outcome = await store.withSignupAdmin<SettingsOutcome>(input.id, keyCheck(input.key), async (event, write) => {
    const refusal = settingsRefusal(event.kind);
    if (refusal) return { ok: false, code: "refused", message: refusal };
    const { confirmed, waiting } = await write.putSettings(open, cap);
    // Lets people off the waiting list while spots are free (promote_waitlist), and commits.
    const summary = await write.finish(toPromote(cap, confirmed, waiting), { summary: true });
    if (!summary) throw new Error("the sign-up settings row is missing after it was written");
    return { ok: true, reply: summaryOf(summary) };
  });
  return outcome === null || outcome === "refused" ? wrongKey : outcome;
}

export type StatusOutcome = { ok: true } | WrongKey | { ok: false; code: "not-found" | "refused"; message: string };

/**
 * Confirms, waitlists or removes one sign-up (set_registration_status), then
 * lets people off the waiting list while spots are free. A director may
 * confirm past the cap: the cap holds sign-ups back, not the director.
 * `registrationId` is null when the id was malformed: the key is still
 * checked first, so a wrong key is refused whatever id it names.
 */
export async function setRegistrationStatus(
  store: Store,
  input: { id: string; key: DirectorKey; registrationId: string | null; status: RegistrationStatus },
): Promise<StatusOutcome> {
  const { registrationId } = input;
<<<<<<< HEAD
  let outcome: StatusOutcome | "refused" | null;
  try {
    outcome = await store.withSignupAdmin<StatusOutcome>(input.id, keyCheck(input.key), async (_event, write) => {
      // A malformed id (null) names no sign-up: answered after the key check, before any lock.
      if (registrationId === null) return { ok: false, code: "not-found", message: NO_SUCH_SIGNUP };
      const settings = await write.lockSettings();
      if (!(await write.setStatus(registrationId, input.status))) return { ok: false, code: "not-found", message: NO_SUCH_SIGNUP };
      // An event that never took sign-ups has no cap to fill: promote_waitlist did nothing then.
      if (settings) await promote(write, settings.cap);
      return { ok: true };
    });
  } catch (e) {
    // Putting a withdrawn sign-up back on the list of a cancelled event: 0010's
    // trigger refuses it and the transaction is rolled back. Withdrawing and
    // the other changes still work while cancelled.
    if (raisedByDatabase(e, "this event was cancelled")) return { ok: false, code: "refused", message: CANCELLED_SIGNUP };
    throw e;
  }
=======
  const outcome = await store.withSignupAdmin<StatusOutcome>(input.id, keyCheck(input.key), async (_event, write) => {
    // A malformed id (null) names no sign-up: answered after the key check, before any lock.
    if (registrationId === null) return { ok: false, code: "not-found", message: NO_SUCH_SIGNUP };
    const { settings, changed, line } = await write.setStatus(registrationId, input.status);
    if (!changed) return { ok: false, code: "not-found", message: NO_SUCH_SIGNUP };
    // Lets people off the waiting list while spots are free (promote_waitlist), and commits.
    // An event that never took sign-ups has no cap to fill: promote_waitlist did nothing then.
    await write.finish(settings ? toPromote(settings.cap, line.confirmed, line.waiting) : []);
    return { ok: true };
  });
>>>>>>> 315650dd6d2a74fba72771aeab13f37c4db6a3ca
  return outcome === null || outcome === "refused" ? wrongKey : outcome;
}
