// Moved here from apps/events/lib/signup-settings.ts (DMS3, same rules) so the web and the
// phone share one copy of the #161 rule.
//
// The director's sign-up settings (open or closed, and the number of spots)
// are saved as one pair. Typing the spots and tapping open straight away fires
// two saves: the spots field's, as it loses focus, and the button's. Each used
// to send the pair as the screen last loaded it, so the button's save, sent
// with the old spots, undid the spots just typed (#161). Here every change
// builds on the newest settings asked for, saved or not, and the saves go out
// one at a time in the order they were asked for.

export type SignupSettings = { open: boolean; cap: number | null };

export type SettingsSaved = { ok: true } | { ok: false; error: string; notDirector?: boolean };

/**
 * Whether a refused save was refused for its spots. The server says CAP_MESSAGE
 * and the old set_signup "Spots must be between 1 and 200"; both start the same.
 * Anything else (no connection, not the director) is not about the field.
 */
export const spotsRefused = (error: string) => error.startsWith("Spots must be between");

/** What the spots field means: 0 is no limit. */
export const capFromSpots = (spots: number): number | null => (spots === 0 ? null : spots);

/**
 * The open/close tap. It flips what the director sees, not the newest change
 * asked for: a second tap before the first save comes back would otherwise
 * flip it back and close what was just opened. The spots are the ones typed,
 * or else the newest asked for, so a spots save still on its way is kept.
 */
export const toggleOpen =
  (shownOpen: boolean, typedSpots: number | null) =>
  (s: SignupSettings): SignupSettings => ({
    open: !shownOpen,
    cap: typedSpots == null ? s.cap : capFromSpots(typedSpots),
  });

export type SaveIo = {
  save: (s: SignupSettings) => Promise<SettingsSaved>;
  /** Loads the settings again, and reports them with `loaded`. Runs after each save, before the next change builds on them. */
  reload: () => Promise<void>;
};

export function settingsSender() {
  // As last loaded from the database, or null while loading.
  let loaded: SignupSettings | null = null;
  // Ahead of what is loaded while saves are on their way.
  let wanted: SignupSettings | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  return {
    loaded(s: SignupSettings) {
      loaded = { ...s };
    },
    change(fn: (s: SignupSettings) => SignupSettings, io: SaveIo): Promise<SettingsSaved> {
      const base = wanted ?? loaded;
      if (!base) return Promise.resolve({ ok: false, error: "Sign-ups are still loading. Try again in a moment." });
      const next = fn(base);
      wanted = next;
      const done = queue.then(async () => {
        try {
          const result = await io.save(next);
          await io.reload();
          return result;
        } finally {
          // Nothing newer was asked for, so what is loaded now is the truth again,
          // including after a refused or failed save.
          if (wanted === next) wanted = null;
        }
      });
      queue = done.catch(() => undefined);
      return done;
    },
  };
}
