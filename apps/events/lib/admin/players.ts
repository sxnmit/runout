// The admin duplicate players screen's logic (/admin/players,
// components/admin.tsx; decision 0051): likely duplicates and a search, pick
// two records, read what a merge would do, and merge. Kept pure so tests run
// it with fake calls. Merging is two steps: ask() only opens a question that
// says what changes; confirm() sends it once, with the preview's token, so the
// server merges exactly the picture the admin read (or says it changed). The
// server checks again that the caller is an admin and writes the merge to the
// audit log (player.merged, ids only). Nothing here holds a phone, an email or
// a rating: the server never sends one.

import type { DuplicatesReply, MergePreviewReply, MergeReply, PlayerCard, PlayerSearchReply } from "@runout/api/account-contract";
import { MERGE_WORDS } from "@runout/domain/player-merge";

type Call<T> = { ok: true; data: T } | { ok: false; code: string; message: string; field: string | null; status: number };

export type PlayerCalls = {
  playerDuplicates(): Promise<Call<DuplicatesReply>>;
  findPlayers(query: string): Promise<Call<PlayerSearchReply>>;
  previewMerge(a: string, b: string): Promise<Call<MergePreviewReply>>;
  mergePlayers(a: string, b: string, token: string): Promise<Call<MergeReply>>;
};

export type PlayersView = {
  groups: DuplicatesReply["groups"];
  loaded: boolean;
  /** The last search's answer, or null before one. */
  found: PlayerCard[] | null;
  /** Up to two records picked to compare, in the order picked. */
  picked: PlayerCard[];
  preview: MergePreviewReply | null;
  /** The merge is waiting for a yes. */
  asking: boolean;
  busy: boolean;
  note: { kind: "done" | "error"; text: string } | null;
};

export const START: PlayersView = { groups: [], loaded: false, found: null, picked: [], preview: null, asking: false, busy: false, note: null };

export const NOTHING_FOUND = "No player records match. Try part of the name, or paste the player's rankings link.";
export const NO_DUPLICATES = "No likely duplicates right now.";

/** The question before the merge: which record goes into which, and that it can't be undone from here. */
export function describeMerge(p: MergePreviewReply): string {
  return `Merge ${p.drop.name} into ${p.keep.name}? Everything listed moves to the record that stays, and the other one becomes a pointer to it. This can't be undone from this page. It's written to the audit log.`;
}

/** What the done note says after a merge. */
export function mergedNote(keep: string, r: MergeReply): string {
  return r.already ? MERGE_WORDS.already : `Merged. ${keep} now holds both records' sign-ups and results.`;
}

const sameCard = (a: PlayerCard, b: PlayerCard) => a.id === b.id;

export function playersController(calls: PlayerCalls, emit: (view: PlayersView) => void, initial: PlayersView = START) {
  let view = initial;
  // Answers for an older search or an older pair are dropped (a later one already asked).
  let searchTurn = 0;
  let previewTurn = 0;
  let listTurn = 0;
  const set = (next: Partial<PlayersView>) => {
    view = { ...view, ...next };
    emit(view);
  };

  const readPreview = async (pair: PlayerCard[]) => {
    const turn = ++previewTurn;
    set({ preview: null, asking: false, busy: true });
    const r = await calls.previewMerge(pair[0].id, pair[1].id);
    if (turn !== previewTurn) return;
    if (!r.ok) return set({ busy: false, note: { kind: "error", text: r.message } });
    set({ busy: false, preview: r.data });
  };

  const loadGroups = async () => {
    const turn = ++listTurn;
    const r = await calls.playerDuplicates();
    if (turn !== listTurn) return;
    if (!r.ok) return set({ loaded: true, note: { kind: "error", text: r.message } });
    set({ loaded: true, groups: r.data.groups });
  };

  return {
    get view() {
      return view;
    },

    load: loadGroups,

    async search(words: string) {
      const turn = ++searchTurn;
      set({ note: null });
      const r = await calls.findPlayers(words);
      if (turn !== searchTurn) return;
      if (!r.ok) return set({ found: [], note: { kind: "error", text: r.message } });
      set({ found: r.data.players, note: r.data.players.length ? null : { kind: "done", text: NOTHING_FOUND } });
    },

    /** Adds a record to the two to compare (a third starts over from it); two picked reads the preview. */
    async pick(card: PlayerCard) {
      if (view.busy && view.asking) return;
      if (view.picked.some((p) => sameCard(p, card))) return;
      const picked = view.picked.length >= 2 ? [card] : [...view.picked, card];
      previewTurn++;
      set({ picked, preview: null, asking: false, busy: false, note: null });
      if (picked.length === 2) await readPreview(picked);
    },

    /** Picks both records of a pair at once (a group's Compare). */
    async compare(a: PlayerCard, b: PlayerCard) {
      if (view.busy && view.asking) return;
      set({ picked: [a, b], preview: null, asking: false, note: null });
      await readPreview([a, b]);
    },

    unpick(card: PlayerCard) {
      if (view.busy && view.asking) return;
      previewTurn++;
      set({ picked: view.picked.filter((p) => !sameCard(p, card)), preview: null, asking: false, busy: false });
    },

    /** Opens the question. Sends nothing. Only for a preview with no clash. */
    ask() {
      if (view.busy || !view.preview || view.preview.clashes.length) return;
      set({ asking: true, note: null });
    },

    cancel() {
      if (view.busy) return;
      set({ asking: false });
    },

    /** Sends the merge the question showed, once, with its token; then reads the list again, so what shows is the server's. */
    async confirm() {
      const p = view.preview;
      if (!view.asking || !p || view.busy) return;
      set({ busy: true });
      const r = await calls.mergePlayers(p.drop.id, p.keep.id, p.token);
      if (!r.ok) {
        // Something changed since the preview: read it again, so the admin sees the new picture before any yes.
        if (r.code === "conflict" && r.field === "token") {
          set({ busy: false, asking: false, note: { kind: "error", text: r.message } });
          return readPreview(view.picked);
        }
        return set({ busy: false, asking: false, note: { kind: "error", text: r.message } });
      }
      set({ busy: false, asking: false, preview: null, picked: [], found: null, note: { kind: "done", text: mergedNote(p.keep.name, r.data) } });
      await loadGroups();
    },
  };
}
