// The director's sign-up settings (open or closed, and the number of spots)
// are saved as one pair. Typing the spots and tapping open straight away fires
// two saves: the spots field's, as it loses focus, and the button's. Each used
// to send the pair as the screen last loaded it, so the button's save, sent
// with the old spots, undid the spots just typed (#161). Here every change
// builds on the newest settings asked for, saved or not, and the saves go out
// one at a time in the order they were asked for.

export type SignupSettings = { open: boolean; cap: number | null };

type Saved = { ok: true } | { ok: false; error: string };

/** What the spots field means: 0 is no limit. */
export const capFromSpots = (spots: number): number | null => (spots === 0 ? null : spots);

export type SaveIo = {
  save: (s: SignupSettings) => Promise<Saved>;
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
    change(fn: (s: SignupSettings) => SignupSettings, io: SaveIo): Promise<Saved> {
      const base = wanted ?? loaded;
      if (!base) return Promise.resolve({ ok: false, error: "Sign-ups are still loading. Try again in a moment." });
      const next = fn(base);
      wanted = next;
      const done = queue.then(async () => {
        const result = await io.save(next);
        await io.reload();
        // Nothing newer was asked for, so what is loaded now is the truth again,
        // including after a refused save.
        if (wanted === next) wanted = null;
        return result;
      });
      queue = done.catch(() => undefined);
      return done;
    },
  };
}
