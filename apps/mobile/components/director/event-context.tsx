// The open event, shared by the director shell (app/director/[id]/_layout.tsx) with its tabs,
// so every tab reads one copy and one save state and the shell polls the server once.
import type { Stored } from "@runout/domain/director/save-state";
import { createContext, use } from "react";
import type { DirectorEvent } from "@/lib/director/use-director-event";

const OpenEvent = createContext<DirectorEvent<Stored> | null>(null);

export const DirectorEventProvider = OpenEvent.Provider;

/** The event the shell opened. Only for screens under app/director/[id]/. */
export function useOpenDirectorEvent<T extends Stored>(): DirectorEvent<T> {
  const event = use(OpenEvent);
  if (!event) throw new Error("useOpenDirectorEvent is for the tabs under app/director/[id]/.");
  return event as unknown as DirectorEvent<T>;
}
