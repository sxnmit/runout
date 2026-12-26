"use client";

// The site header every public area page shares: the logo (a link home), the
// theme toggle, the account link (Account, or Sign in back to this page), and a
// row of links to the site's areas (lib/site-links.ts).

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Logo, ThemeToggle } from "@runout/ui";
import { SITE_LINKS, accountLink, isHere } from "@/lib/site-links";
import { useSignIn } from "@/lib/account-token";
import "@/app/site-nav.css";

export function SiteHeader() {
  const path = usePathname() ?? "";
  const account = accountLink(useSignIn().kind, path);
  return (
    <>
      <header className="top">
        <Logo />
        <div className="top-actions">
          {account && (
            <Link href={account.href} className="icon-btn site-account" aria-current={isHere(path, "/account") ? "page" : undefined}>
              {account.label}
            </Link>
          )}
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
