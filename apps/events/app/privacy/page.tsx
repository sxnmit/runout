import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@runout/ui";
import { CURRENT_VERSIONS, RETENTION_DAYS } from "@runout/domain/accounts";

export const metadata: Metadata = { title: "Privacy notice (draft) · Runout", robots: { index: false } };

// The in-app summary of docs/legal/privacy-notice-draft.md. DRAFT until a
// lawyer reviews it; the version id below changes with every new version, and
// accounts are asked to agree again. Public wording: sunny-review.
export default function Page() {
  return (
    <main className="app">
      <header className="top">
        <Logo />
      </header>
      <div className="content stack">
        <span className="eyebrow">Draft {CURRENT_VERSIONS.privacy}, under legal review</span>
        <h1 className="title">Privacy notice</h1>
        <p className="banner">This is a draft. It will change after a lawyer reviews it, and we&apos;ll ask you to agree again.</p>
        <section className="card stack">
          <h2>What we keep</h2>
          <p>
            For an account: your email and a hashed password (with our sign-in provider), the name you choose, and which version of this notice and the terms you agreed to. Marketing email is
            optional and starts off.
          </p>
          <p>For an event sign-up: your name, phone and, if you give them, your email and Fargo details. The event&apos;s director sees them to run the event. Names and results show on the event&apos;s live view.</p>
          <p>We don&apos;t collect your birth date, address, location or card numbers, and we never sell your information or use it for ads.</p>
        </section>
        <section className="card stack">
          <h2>How long</h2>
          <p>
            Your account lasts until you delete it, then it&apos;s removed at once. Our security log of account changes keeps ids only, for {Math.round(RETENTION_DAYS.auditLog / 365)} years. Sign-ups stay with
            their events.
          </p>
        </section>
        <section className="card stack">
          <h2>Your choices</h2>
          <p>
            On <Link href="/account">your account</Link> you can download everything we keep about your account, change your name, turn marketing email off, and delete your account.
          </p>
          <p>You can also complain to the Office of the Privacy Commissioner of Canada, or in Quebec to the Commission d&apos;accès à l&apos;information.</p>
        </section>
        <section className="card stack">
          <h2>Who helps us run Runout</h2>
          <p>Our database and sign-in provider, our web host, our error reporting service and, for payments, Stripe. They may store data outside Quebec and Canada.</p>
        </section>
      </div>
    </main>
  );
}
