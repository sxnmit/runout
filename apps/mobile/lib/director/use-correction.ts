// One corrector (@runout/domain/director/correction: Edit, Save, Cancel for a sign-up's or a team
// request's details) for the life of a Sign-ups tab, and its state as it changes. The draft lives
// only here, in memory, like the list it came from.

import { useState, useSyncExternalStore } from "react";
import type { Correction, Corrector } from "@runout/domain/director/correction";

export function useCorrector<D>(make: () => Corrector<D>): [Corrector<D>, Correction<D> | null] {
  const [corrector] = useState(make);
  const state = useSyncExternalStore(corrector.subscribe, corrector.state, corrector.state);
  return [corrector, state];
}
