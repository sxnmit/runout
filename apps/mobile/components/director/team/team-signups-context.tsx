// DMS8 the team requests the team shell reads once (lib/director/use-team-signups.ts), shared with
// its tabs: the Sign-ups tab shows them and Settings says whether the shared sign-up page takes
// registrations. Held in memory only, like the hook.
import { createContext, use } from "react";
import type { TeamSignups } from "@/lib/director/use-team-signups";

const OpenTeamSignups = createContext<TeamSignups | null>(null);

export const TeamSignupsProvider = OpenTeamSignups.Provider;

/** The team requests the shell polls. Only for screens under app/director/team/[id]/. */
export function useOpenTeamSignups(): TeamSignups {
  const signups = use(OpenTeamSignups);
  if (!signups) throw new Error("useOpenTeamSignups is for the tabs under app/director/team/[id]/.");
  return signups;
}
