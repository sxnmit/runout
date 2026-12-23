// DMS3 stub (apps/mobile/tests/dms3-contract.md, "Moves"). The Builder moves
// apps/events/lib/signup-settings.ts here unchanged in behaviour (the #161 rule: every
// settings change builds on the newest settings asked for and the saves go out one at a
// time), and points the web import here, so web and phone keep one copy.

export type SignupSettings = { open: boolean; cap: number | null };

export type SettingsSaved = { ok: true } | { ok: false; error: string; notDirector?: boolean };

export type SaveIo = {
  save: (s: SignupSettings) => Promise<SettingsSaved>;
  /** Loads the settings again, and reports them with `loaded`. Runs after each save, before the next change builds on them. */
  reload: () => Promise<void>;
};

const notBuilt = (name: string, ...given: unknown[]): never => {
  throw new Error(`DMS3: ${name} is not built yet (${given.length} given)`);
};

/** Whether a refused save was refused for its spots (CAP_MESSAGE and the old set_signup words both start "Spots must be between"). */
export const spotsRefused = (error: string): boolean => notBuilt("spotsRefused", error);

/** What the spots field means: 0 is no limit. */
export const capFromSpots = (spots: number): number | null => notBuilt("capFromSpots", spots);

/** The open/close tap: flips what the director sees; the spots are the ones typed, or else the newest asked for. */
export const toggleOpen =
  (shownOpen: boolean, typedSpots: number | null) =>
  (s: SignupSettings): SignupSettings =>
    notBuilt("toggleOpen", shownOpen, typedSpots, s);

export function settingsSender(): {
  loaded(s: SignupSettings): void;
  change(fn: (s: SignupSettings) => SignupSettings, io: SaveIo): Promise<SettingsSaved>;
} {
  return notBuilt("settingsSender");
}
