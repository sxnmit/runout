"use client";
// /memberships/pass/[id]: the member pass on the web, to show at a hall's counter from a phone's
// browser. The same words and rules as the app's pass (@runout/domain/member-check): the hall,
// the person's name as the hall's member list shows it, Member or Not a member right now, the
// plan and the same status line staff see, a clock that ticks to the second (an old screenshot
// shows a frozen time) and when Runout last said so. The read is the player's own list
// (GET /api/v1/memberships/me); nothing else is sent, and no id, code, email or phone is shown.
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { membershipClient, type MyMembership } from "@runout/api/membership-client";
import { clockDay, clockText, memberPass, passCheck } from "@runout/domain/member-check";
import { useNow } from "@/components/ui";
import { MEMBERSHIPS_OFF, MembershipsPage, Said, SignInFirst, tokenOf, useMembershipSession } from "@/components/memberships";

type Read = { kind: "loading" } | { kind: "failed"; message: string } | { kind: "ready"; rows: MyMembership[]; holder: string | null; at: number };

export const UNREACHABLE = "Couldn't reach Runout to check your membership. Staff can still find you by name in the hall's member list.";

export function MemberPass({ id }: { id: string }) {
  const session = useMembershipSession();
  const token = tokenOf(session);
  const now = useNow(1000);
  const [read, setRead] = useState<Read>({ kind: "loading" });
  const [checking, setChecking] = useState(false);
  // Why the last check again failed, with what was loaded before kept on screen.
  const [stale, setStale] = useState("");

  const load = useCallback(async () => {
    if (!token) return;
    setChecking(true);
    const r = await membershipClient(token).mine();
    setChecking(false);
    if (r.ok) {
      setStale("");
      setRead({ kind: "ready", rows: r.data.memberships, holder: typeof r.data.holder === "string" ? r.data.holder : null, at: Date.now() });
    } else {
      setRead((before) => (before.kind === "ready" ? before : { kind: "failed", message: UNREACHABLE }));
      setStale(r.message);
    }
  }, [token]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  if (session.kind === "off") return <MembershipsPage eyebrow="Runout account" title="Member pass"><p className="muted">{MEMBERSHIPS_OFF}</p></MembershipsPage>;
  if (session.kind === "loading") return <MembershipsPage eyebrow="Runout account" title="Member pass"><p className="empty">Loading</p></MembershipsPage>;
  if (session.kind === "signed-out") return <MembershipsPage eyebrow="Runout account" title="Member pass"><SignInFirst what="show your member pass" /></MembershipsPage>;

  const m = read.kind === "ready" ? (read.rows.find((r) => r.id === id) ?? null) : null;
  const pass = m && read.kind === "ready" ? memberPass(m, read.holder, now) : null;
  const check = read.kind === "ready" ? passCheck(read.at, now) : null;
  const good = pass !== null && pass.member && check !== null && check.fresh;

  return (
    <MembershipsPage eyebrow="Runout account" title="Member pass">
      {read.kind === "loading" && <p className="empty">Checking your membership</p>}
      {read.kind === "failed" && (
        <div className="card stack">
          <p className="banner" role="alert">{read.message}</p>
          <button className="btn" disabled={checking} onClick={() => void load()}>
            Try again
          </button>
        </div>
      )}
      {read.kind === "ready" && pass === null && (
        <div className="card stack">
          <p>{"This pass isn't in your memberships. Open it from Your memberships, signed in to the account that holds it."}</p>
          <Link className="btn" href="/memberships">
            Your memberships
          </Link>
        </div>
      )}
      {pass && check && (
        <>
          <section
            className={`card stack member-pass${good ? " good" : ""}`}
            aria-label={`${pass.headline} at ${pass.venue}. ${pass.holder}. ${pass.plan}. ${pass.line}.`}
          >
            <span className="eyebrow">{pass.venue}</span>
            <p className="member-pass-headline">{pass.headline}</p>
            <p className="member-pass-holder">{pass.holder}</p>
            <div className="member-pass-plan">
              <span className="eyebrow">Plan</span>
              <strong>{pass.plan}</strong>
              <span>{pass.line}</span>
            </div>
            <div className="member-pass-clock" aria-live="off">
              <span className={`member-pass-tick${Math.floor(now / 1000) % 2 === 0 ? " on" : ""}`} aria-hidden />
              <span>
                <strong>{clockText(now)}</strong>
                <br />
                <span className="muted">{clockDay(now)}</span>
              </span>
            </div>
            <p className="muted">{pass.note}</p>
          </section>
          <p className={check.fresh ? "muted" : "banner"} role="status" aria-live="polite">
            {check.words}
          </p>
          <Said text={stale} alert />
          <button className={check.fresh ? "btn" : "btn primary"} disabled={checking} onClick={() => void load()}>
            {checking ? "Checking" : "Check again"}
          </button>
        </>
      )}
    </MembershipsPage>
  );
}
