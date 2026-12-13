export type Section = { href: string; label: string; children?: Section[] };

export const ADMIN: Section[] = [
  { href: "/admin/tables", label: "Tables" },
  { href: "/admin/rates", label: "Rates" },
  { href: "/admin/staff", label: "Staff" },
  { href: "/admin/settings", label: "Settings" },
];

/** The back office's sections, in nav order. Every href has a page under app/. */
export const SECTIONS: Section[] = [
  { href: "/floor", label: "Floor" },
  { href: "/tabs", label: "Tabs" },
  { href: "/menu", label: "Menu" },
  { href: "/revenue", label: "Revenue" },
  { href: "/admin", label: "Admin", children: ADMIN },
];

/** Whether a nav link is the current page or one of its sub-pages. */
export function isCurrent(href: string, pathname: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}
