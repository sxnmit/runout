import Link from "next/link";

/** The heading every page opens with. Admin's pages link back to Admin above it. */
export function PageHead({ title, parent }: { title: string; parent?: { href: string; label: string } }) {
  return (
    <div className="page-head">
      {parent && (
        <Link className="eyebrow" href={parent.href}>
          ‹ {parent.label}
        </Link>
      )}
      <h1 className="title">{title}</h1>
    </div>
  );
}

/** Stands in for a section's content until it is built. */
export function Placeholder({ children }: { children: React.ReactNode }) {
  return (
    <section className="card placeholder">
      <p className="label muted">Coming soon</p>
      <p>{children}</p>
    </section>
  );
}
