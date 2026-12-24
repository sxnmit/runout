// The team page's view of its own captain's changes (captain.ts, CaptainChange): what a call
// answered goes on the screen at once, and the page reads the team again behind it. A fresh
// read replaces these edits, since it already holds them.

import { useState } from "react";
import { addEdit, shownTeam, type CaptainChange, type Edits } from "./captain.ts";
import type { TeamView } from "./types.ts";

export function useCaptainEdits(loaded: TeamView | null): { team: TeamView | null; apply(change: CaptainChange): void } {
  const [edits, setEdits] = useState<Edits>(null);
  return {
    team: loaded ? shownTeam(loaded, edits) : null,
    apply(change) {
      if (loaded) setEdits((now) => addEdit(now, loaded, change));
    },
  };
}
