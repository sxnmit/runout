import type { Metadata } from "next";
import Link from "next/link";
import { PageHead } from "@/components/page";
import { ADMIN } from "@/lib/sections";

export const metadata: Metadata = { title: "Admin" };

export default function AdminPage() {
  return (
    <>
      <PageHead title="Admin" />
      <nav aria-label="Admin">
        <ul className="link-list">
          {ADMIN.map((s) => (
            <li key={s.href}>
              <Link href={s.href}>{s.label}</Link>
            </li>
          ))}
        </ul>
      </nav>
    </>
  );
}
