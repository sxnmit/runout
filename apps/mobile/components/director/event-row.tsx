// DMS1 STUB (test-first). Contract: apps/mobile/tests/dms1-contract.md, "components/director/event-row.tsx".
// One line of "Events I run on this phone": name, date, status, a save-state dot. Taps open
// directorPath(row.id); the remove action asks first, then calls onRemove.
import type { SaveState } from "@runout/domain/director/save-state";
import type { DirectorRow } from "@/lib/director/store";

export function EventRow({ row, save, onOpen, onRemove }: { row: DirectorRow; save: SaveState; onOpen: () => void; onRemove: () => void }) {
  void row;
  void save;
  void onOpen;
  void onRemove;
  return null;
}
