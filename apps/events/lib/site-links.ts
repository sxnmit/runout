// The site's areas, in the order the site nav (components/site-nav.tsx)
// shows them. Add an area here and every page with the site header gets it.

export const SITE_LINKS: readonly { href: string; label: string }[] = [
  // Home has a pill too, so every page with the site header shows where you are (design review 1).
  { href: "/", label: "Home" },
  { href: "/venues", label: "Venues" },
  { href: "/me", label: "My sign-ups" },
  { href: "/practice", label: "Practice" },
  { href: "/memberships", label: "Memberships" },
  { href: "/leagues", label: "Leagues" },
  { href: "/rankings", label: "Rankings" },
];

/** True when `path` is the link's page or a page under it. */
export const isHere = (path: string, href: string) => path === href || (href !== "/" && path.startsWith(`${href}/`));
