// The admin pages, as the account page lists them for an admin (audit gap: /admin
// was linked from nowhere). Only a signed-in account with the admin role gets
// them; for everyone else the pages answer not-found (lib/admin/gate.ts) and the
// account page lists nothing, so it doesn't say they exist.

import type { Role } from "@runout/domain/accounts";

export const ADMIN_LINKS: readonly { href: string; label: string }[] = [
  { href: "/admin/people", label: "People and roles" },
  { href: "/admin/audit", label: "Audit log" },
  { href: "/admin/halls", label: "Hall pages" },
  { href: "/admin/players", label: "Duplicate players" },
];

export const adminLinks = (roles: readonly (Role | string)[]) => (roles.includes("admin") ? ADMIN_LINKS : []);
