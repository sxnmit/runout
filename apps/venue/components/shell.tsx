"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Logo, ThemeToggle } from "@runout/ui";
import { SECTIONS, isCurrent } from "@/lib/sections";

/**
 * Header and section nav around every back-office page. On a phone the nav is a
 * tab bar at the bottom, in reach of a thumb on the floor; on a tablet at the bar
 * it is a sidebar that also lists Admin's pages.
 */
export function VenueShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <div className="venue">
      <header className="top">
        <Logo />
        <div className="top-actions">
          <ThemeToggle />
        </div>
      </header>
      <nav className="venue-nav" aria-label="Sections">
        <ul>
          {SECTIONS.map((s) => (
            <li key={s.href}>
              <Link href={s.href} aria-current={isCurrent(s.href, pathname) ? "page" : undefined}>
                {s.label}
              </Link>
              {s.children && (
                <ul className="venue-subnav">
                  {s.children.map((c) => (
                    <li key={c.href}>
                      <Link href={c.href} aria-current={isCurrent(c.href, pathname) ? "page" : undefined}>
                        {c.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      </nav>
      <main className="venue-main">{children}</main>
    </div>
  );
}
