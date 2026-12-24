"use client";

// The site header every public area page shares (v1 look, Dec 24): one sticky row, full width
// whatever the page's column, with the wordmark (a link home) on the left and the site's areas
// (lib/site-links.ts) as pills on the right, laid out like shadcn/ui's NavigationMenu. 64 px on a
// laptop; 56 px on a phone, where the pills scroll sideways beside the wordmark with a fade at the
// edge. The current area is a raised pill with a yellow dot, never an underline.

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Logo } from "@runout/ui";
import { SITE_LINKS, isHere } from "@/lib/site-links";
import "@/app/site-nav.css";

export function SiteHeader() {
  const path = usePathname() ?? "";
  return (
    <header className="top site-top">
      <div className="site-top-row">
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
      </div>
    </header>
  );
}
