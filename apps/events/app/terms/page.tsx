import type { Metadata } from "next";
import { Logo } from "@runout/ui";
import { CURRENT_VERSIONS } from "@runout/domain/accounts";

export const metadata: Metadata = { title: "Terms (draft) · Runout", robots: { index: false } };

// A placeholder until a lawyer writes the terms (privacy notice draft, open
// question 8). Public wording: sunny-review.
export default function Page() {
  return (
    <main className="app">
      <header className="top">
        <Logo />
      </header>
      <div className="content stack">
        <span className="eyebrow">Draft {CURRENT_VERSIONS.terms}, under legal review</span>
        <h1 className="title">Terms of use</h1>
        <p className="banner">This is a draft. It will change after a lawyer reviews it, and we&apos;ll ask you to agree again.</p>
        <section className="card stack">
          <p>Use Runout to run and play in pool events fairly. Don&apos;t sign up as someone else, and don&apos;t try to get at other people&apos;s data.</p>
          <p>Directors are responsible for their events, entry fees and prizes. Runout keeps the bracket and results; it doesn&apos;t hold anyone&apos;s money.</p>
          <p>You can stop using Runout and delete your account at any time.</p>
        </section>
      </div>
    </main>
  );
}
