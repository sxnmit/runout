// DMS1 STUB (test-first). Contract: apps/mobile/tests/dms1-contract.md, "components/director/save-state.tsx".
// The save-state chip every director screen shows: Saved / Saving / Saved offline / Not saved
// (saveStateLabel from @runout/domain/director/save-state), with state.message under it when set.
import type { SaveState } from "@runout/domain/director/save-state";

export function SaveStateChip({ state }: { state: SaveState }) {
  void state;
  return null;
}
