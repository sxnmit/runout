// The director event shell's tabs, in order. app/director/[id]/_layout.tsx draws them; each
// name is a route file app/director/[id]/<name>.tsx owned by a later slice (DMS3 to DMS5).

export type DirectorTab = { name: "players" | "signups" | "round" | "payouts"; label: string };

export const DIRECTOR_TABS: readonly DirectorTab[] = [
  { name: "players", label: "Players" },
  { name: "signups", label: "Sign-ups" },
  { name: "round", label: "Round" },
  { name: "payouts", label: "Payouts" },
];
