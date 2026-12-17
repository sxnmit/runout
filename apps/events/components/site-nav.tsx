"use client";

// The site header every public area page shares: the logo (a link home), the
// theme toggle, and a row of links to the site's areas (lib/site-links.ts).

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Logo, ThemeToggle } from "@runout/ui";
import { SITE_LINKS, isHere } from "@/lib/site-links";
import "@/app/site-nav.css";

export function SiteHeader() {
  const path = usePathname() ?? "";
  return (
    <>
      <header className="top">
        <Logo />
        <div className="top-actions">
          <ThemeToggle />
        </div>
      </header>
      <nav className="site-nav" aria-label="Site">
        {SITE_LINKS.map((l) => (
          <Link key={l.href} href={l.href} className="icon-btn" aria-current={isHere(path, l.href) ? "page" : undefined}>
            {l.label}
          </Link>
        ))}
      </nav>
    </>
  );
}
