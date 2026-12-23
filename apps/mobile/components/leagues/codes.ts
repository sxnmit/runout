// The league codes held on this phone: a captain code (runs a team), a player's roster row and
// leave code. The server shows each once, so they live in the device's secure store, never
// plain app storage, and only leave the phone in a call to the Runout server about that team.
// PL8 (tests/pl8-contract.md, line 3). Stub: the Builder fills it in.

import type { KeyStore } from "../../lib/session-store.ts";

export type TeamCode = {
  leagueId: string;
  seasonId: string;
  teamId: string;
  teamName: string;
  role: "captain" | "player";
  captainCode?: string;
  rosterId?: string;
  leaveCode?: string;
  /** When it was saved here (ISO 8601). */
  at: string;
};

export function createTeamCodes(store: KeyStore): {
  list(): Promise<TeamCode[]>;
  get(teamId: string): Promise<TeamCode | null>;
  put(entry: TeamCode): Promise<TeamCode>;
  remove(teamId: string): Promise<void>;
} {
  void store;
  const notBuilt = (): never => {
    throw new Error("not built");
  };
  return { list: notBuilt, get: notBuilt, put: notBuilt, remove: notBuilt };
}

export type TeamCodes = ReturnType<typeof createTeamCodes>;
