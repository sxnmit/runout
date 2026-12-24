"use client";

// The site header every public area page shares: a sticky top bar with the wordmark (a link
// home) and the site's areas (lib/site-links.ts) as a row of pills, laid out like shadcn/ui's
// NavigationMenu, in a row under the wordmark that scrolls sideways when it doesn't fit. The
// current area is a raised pill with a yellow dot, never an underline (v1 look, Dec 24).

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Logo } from "@runout/ui";
import { SITE_LINKS, isHere } from "@/lib/site-links";
import "@/app/site-nav.css";

export function SiteHeader() {
  const path = usePathname() ?? "";
  return (
    <header className="top site-top">
      <Logo />
      <nav className="site-nav" aria-label="Site">
        <ul>
          {SITE_LINKS.map((l) => (
            <li key={l.href}>
              <Link href={l.href} className="site-nav-link" aria-current={isHere(path, l.href) ? "page" : undefined}>
                {l.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </header>
  );
}
