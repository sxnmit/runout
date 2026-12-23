// The league screens' dependencies in the app: the app's own api (with the sign-in token
// source) and the codes in the device's secure store. Kept out of calls.ts so Node tests can
// load calls.ts without React Native. PL8 (tests/pl8-contract.md, line 10).

import { api } from "@/lib/api";
import { deviceStore } from "@/lib/device-store";
import type { LeagueDeps } from "./calls.ts";
import { createTeamCodes } from "./codes.ts";

let deps: LeagueDeps | null = null;

/** The same object every call, so every screen's code changes go through one queue. */
export function appLeagueDeps(): LeagueDeps {
  deps ??= { api, codes: createTeamCodes(deviceStore()) };
  return deps;
}
