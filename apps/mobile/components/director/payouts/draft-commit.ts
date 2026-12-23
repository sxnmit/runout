// DMS5 Payouts tab, without React: one typed amount saves once. The phone's setting field
// commits on Return and on blur, and a single-line TextInput blurs on Return, so both fire for
// one edit, in the same tick, with the same render's draft. Like the web's NumberField (which
// clears its draft before onCommit), commit takes the draft before it saves, so the second
// call finds nothing and a good amount makes one save and one Undo step. A save that fails or
// is refused puts the text back, unless the director typed more in the meantime.
// Plain .ts so Node tests load it. Contract: apps/mobile/tests/dms5-contract.md (A2).

/** What a commit did: nothing to save, saved, or kept the text (refused or failed). */
export type DraftOutcome = "none" | "saved" | "kept";

export type DraftCommit = {
  /** The director typed this text. */
  typed(text: string): void;
  /** The text typed and not yet committed, or null. */
  text(): string | null;
  /** Hands the draft to save once and clears it first; Return plus blur reach save once. */
  commit(save: (text: string) => Promise<boolean>): Promise<DraftOutcome>;
};

export function createDraftCommit(): DraftCommit {
  let draft: string | null = null;
  return {
    typed(text) {
      draft = text;
    },
    text: () => draft,
    async commit(save) {
      const taken = draft;
      if (taken == null) return "none";
      draft = null;
      let ok = false;
      try {
        ok = await save(taken);
      } finally {
        if (!ok && draft == null) draft = taken;
      }
      return ok ? "saved" : "kept";
    },
  };
}
