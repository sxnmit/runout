// The site's areas, in the order the site nav (components/site-nav.tsx)
// shows them. Add an area here and every page with the site header gets it.

export const SITE_LINKS: readonly { href: string; label: string }[] = [
  { href: "/events", label: "Events" },
  { href: "/venues", label: "Venues" },
  { href: "/me", label: "My sign-ups" },
  { href: "/practice", label: "Practice" },
  { href: "/memberships", label: "Memberships" },
  { href: "/leagues", label: "Leagues" },
  { href: "/rankings", label: "Rankings" },
];

/** True when `path` is the link's page or a page under it. */
export const isHere = (path: string, href: string) => path === href || path.startsWith(`${href}/`);

/** Who is signed in, as the header needs it (lib/sign-in-source.ts's kinds). */
export type SignInKind = "off" | "loading" | "signed-out" | "in";

/**
 * The header's account link: "Account" when signed in (and while the session is
 * still being read, so the header doesn't flicker), "Sign in" when signed out,
 * coming back to the page they were on; nothing on a build without accounts. An
 * account page never sends back to itself, so a sign-in can't loop.
 */
export function accountLink(kind: SignInKind, path: string): { href: string; label: string } | null {
  if (kind === "off") return null;
  if (kind !== "signed-out") return { href: "/account", label: "Account" };
  const back = path.startsWith("/") && !path.startsWith("//") && !isHere(path, "/account") ? path : null;
  return { href: back && back !== "/" ? `/account/sign-in?next=${encodeURIComponent(back)}` : "/account/sign-in", label: "Sign in" };
}
