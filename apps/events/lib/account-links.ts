// Which of this device's sign-ups can be linked to the signed-in account: the
// ones whose private code this device still holds (lib/my-signup.ts keeps it
// under runout:signup:<event id>). The code is the proof the sign-up is
// theirs; it goes only to our own server, which checks it and links the
// player record behind it (migration 0100, server_account_link_player).

import { isSignupCode } from "@runout/domain/signup";
import { readMySignups, type KeyValue, type MySignupEntry } from "./my-signups.ts";

export type Linkable = { eventId: string; eventName: string; name: string; code: string };

const codeSlot = (eventId: string) => `runout:signup:${eventId}`;

/** This device's sign-ups that have a private code, newest first, without repeats. */
export function linkableSignups(store: KeyValue | null, entries: MySignupEntry[] = readMySignups(store)): Linkable[] {
  if (!store) return [];
  const seen = new Set<string>();
  const out: Linkable[] = [];
  for (const entry of [...entries].sort((a, b) => b.signedUpAt - a.signedUpAt)) {
    if (seen.has(entry.eventId)) continue;
    seen.add(entry.eventId);
    let code: string | null = null;
    try {
      code = store.getItem(codeSlot(entry.eventId));
    } catch {
      code = null;
    }
    if (isSignupCode(code)) out.push({ eventId: entry.eventId, eventName: entry.eventName, name: entry.name, code });
  }
  return out;
}
