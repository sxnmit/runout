"use client";

import { useId, useState } from "react";
import { NumberField } from "@/components/fields";
import { Pill, SectionTitle, Switch } from "@/components/kit";
import { WinnerBanner } from "@/components/ui";
import { payouts, updateSettings, type Tournament } from "@runout/domain/engine";
import { cloudEnabled } from "@/lib/store";
import type { Apply, ShareLink } from "@/lib/use-event";
import "@/app/makeover/payouts.css";

// The director's Payouts tab (makeover part 6). One job per block, loudest first (D10):
// the two prizes are the big element, the money in and who still owes is one medium block,
// and the settings and share links fold away under "Event settings". The maths is the
// engine's payouts(); this file only lays it out.

export function PayoutsTab({
  t,
  apply,
  share,
}: {
  t: Tournament;
  apply: Apply<Tournament>;
  share: (which: ShareLink) => void;
}) {
  const p = payouts(t);
  const deposit = t.depositToHold === true;
  const ids = useId();
  // Always folded when the tab opens, so the prizes and the money are what is in view. A
  // tap (or Enter or Space) on the heading opens it; the chevron and aria-expanded show which.
  const [settingsOpen, setSettingsOpen] = useState(false);

  return (
    <div className="stack payouts">
      <WinnerBanner t={t} />

      <section className="card prizes" aria-labelledby={`${ids}-prizes`}>
        <SectionTitle id={`${ids}-prizes`}>Prizes</SectionTitle>
        <div className="prize-row">
          <div className="money prize">
            <span>1st place</span>
            <b>${p.first}</b>
          </div>
          <div className="money prize">
            <span>2nd place</span>
            <b>${p.second}</b>
          </div>
        </div>
      </section>

      <section className="money-block" aria-labelledby={`${ids}-money`}>
        <SectionTitle id={`${ids}-money`}>Entry money</SectionTitle>
        <div className="list">
          <div className="money">
            <span>
              {p.entrants} players × ${t.entryFee}
            </span>
            <b>${p.expected}</b>
          </div>
          <div className="money">
            <span>Your cut</span>
            <b>${p.house}</b>
          </div>
          <div className="money">
            <span>
              Collected so far ({p.paidCount} of {p.entrants})
            </span>
            <b>${p.collected}</b>
          </div>
          {/* Who still owes sits in the same box as the money it is about. A status, so the
              attention colour, not the red that means deleting or a real problem (D25). */}
          {p.unpaid.length > 0 ? (
            <p className="money-owing">Still owing: {p.unpaid.map((x) => x.name).join(", ")}</p>
          ) : (
            p.entrants > 0 && (
              <p className="money-settled">
                <Pill tone="ok">Everyone has paid</Pill>
              </p>
            )
          )}
        </div>
      </section>

      <section className="fold" aria-labelledby={`${ids}-settings-title`}>
        <h2 className="fold-head">
          <button
            type="button"
            className="fold-toggle"
            aria-expanded={settingsOpen}
            aria-controls={`${ids}-settings-body`}
            aria-labelledby={`${ids}-settings-title`}
            aria-describedby={`${ids}-settings-summary`}
            onClick={() => setSettingsOpen((open) => !open)}
          >
            <span className="fold-text">
              <span className="fold-title" id={`${ids}-settings-title`}>
                Event settings
              </span>
              <span className="fold-summary" id={`${ids}-settings-summary`}>
                Entry, your cut, prize split, tables and share links
              </span>
            </span>
            <span className="fold-chevron" aria-hidden="true" />
          </button>
        </h2>
        <div className="fold-body" id={`${ids}-settings-body`} hidden={!settingsOpen}>
          <div className="grid-3">
            <NumberField short label="Entry ($)" value={t.entryFee} onCommit={(n) => apply((x) => updateSettings(x, { entryFee: n }))} />
            <NumberField
              short
              label="Your cut each ($)"
              value={t.houseFee}
              onCommit={(n) => apply((x) => updateSettings(x, { houseFee: n }))}
            />
            <NumberField short label="1st gets (%)" value={t.firstPct} onCommit={(n) => apply((x) => updateSettings(x, { firstPct: n }))} />
          </div>
          <NumberField short label="Tables" value={t.tables} onCommit={(n) => apply((x) => updateSettings(x, { tables: n }))} />
          {/* A setting, so a switch, never a filled button (D2). */}
          <Switch
            label="Deposit needed to hold a spot"
            checked={deposit}
            describedBy={`${ids}-deposit-note`}
            disabled={t.status !== "setup"}
            onChange={() => apply((x) => updateSettings(x, { depositToHold: x.depositToHold !== true }))}
          />
          <p id={`${ids}-deposit-note`} className="small muted">
            Just a note for you. Runout won&apos;t ask players for a deposit or track who paid, and players don&apos;t see this.
          </p>

          <SectionTitle level={3}>Share links</SectionTitle>
          <div className="share-links">
            <button className="btn" onClick={() => share("public")}>
              Share live view
            </button>
            <button className="btn" onClick={() => share("board")}>
              Share big-screen board
            </button>
            <button className="btn" onClick={() => share("director")}>
              Share director link
            </button>
          </div>
          <p className="small muted">The director link lets someone run this event with you. Send it only to a co-director.</p>
          {!cloudEnabled && (
            <p className="small muted">The live view only works on this device until the database is connected. See the README.</p>
          )}
        </div>
      </section>
    </div>
  );
}
