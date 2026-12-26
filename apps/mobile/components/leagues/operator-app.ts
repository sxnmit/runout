// The operator screens' dependencies in the app (docs/decisions/0043-league-operator-on-phone.md):
// the operator key store on the device's secure store, and who is signed in. Kept out of
// operator.ts so Node tests load that without React Native or Supabase.

import { authClient } from "@/lib/auth";
import { deviceStore } from "@/lib/device-store";
import { createOperatorKeys, type OperatorKeys } from "./operator-keys.ts";

let keys: OperatorKeys | null = null;

/** The same object every call, so every change to the store goes through one queue. */
export function operatorKeys(): OperatorKeys {
  keys ??= createOperatorKeys(deviceStore());
  return keys;
}

/** The Supabase user id signed in on this phone now, or null. */
export async function signedInAccount(): Promise<string | null> {
  const client = authClient();
  if (!client) return null;
  try {
    const { data } = await client.auth.getSession();
    return data.session?.user.id ?? null;
  } catch {
    return null;
  }
}
