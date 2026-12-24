"use client";

// What a director can do to an event as a whole: call it off and open it
// again, stop a lives tournament early, take it off this phone, or delete it
// for everyone. Shared by the lives and team director screens.

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { REASON_MAX, confirmsDelete, type Cancelled } from "@runout/domain/lifecycle";
import { cloudEnabled } from "@/lib/store";
import { STATE_BANNER, focusWhatChanged } from "@/lib/focus-change";
import type { ShareLink } from "@/lib/use-event";
import { namesList } from "@/components/ui";

/**
 * At the top of every director tab when a running tournament has had no
 * change for 12 hours: it probably finished at the hall without the last
 * results entered (#197).
 */
export function LeftRunningBanner({ onFinish, onEndEarly, onStillPlaying }: { onFinish: () => void; onEndEarly: () => void; onStillPlaying: () => void }) {
  return (
    <div className="banner stack" style={{ gap: 6 }} role="status" aria-label="Did this tournament finish?">
      <span className="label">Did this tournament finish?</span>
      <span>Nothing has changed for 12 hours. If play is over, finish it so players see the result and the live page stops saying Live.</span>
      <div className="confirm">
        <button className="btn primary" onClick={onFinish}>
          Finish it
        </button>
        <button className="btn" onClick={onEndEarly}>
          End early
        </button>
        <button className="btn" onClick={onStillPlaying}>
          Still playing
        </button>
      </div>
    </div>
  );
}

/** A one-line message for the start page, shown once after an event leaves this device. */
export const FLASH = "runout:flash";

function leave(router: ReturnType<typeof useRouter>, message: string) {
  try {
    sessionStorage.setItem(FLASH, message);
  } catch {
    // No session storage (private mode): the start page just won't say it.
  }
  router.replace("/");
}

/** At the top of every director tab while the event is called off. */
export function CancelledBanner({ cancelled, onReopen }: { cancelled: Cancelled; onReopen: () => unknown }) {
  return (
    <div className="banner called-off stack" style={{ gap: 6 }} role="status" tabIndex={-1} data-focus={STATE_BANNER}>
      <span className="label">Cancelled</span>
      <span>
        Players see that it&apos;s cancelled{cancelled.reason ? `: “${cancelled.reason}”` : ""}. Sign-ups are closed and
        play is paused until you reopen it.
      </span>
      <button className="btn" onClick={() => reopenAndFocus(onReopen)}>
        Reopen the event
      </button>
    </div>
  );
}

/** Reopen, then put the focus on the screen's heading: the banner and its button are gone. */
function reopenAndFocus(onReopen: () => unknown) {
  if (onReopen() !== false) focusWhatChanged();
}

/** What ending a lives tournament now would mean, worked out before the director commits. */
export type EndPreview = { names: string[]; prize: number; each: number; leftover: number };

/**
 * What finishing a lives tournament with a named result needs: the players
 * still in to pick from, what 1st and 2nd are paid, and the rule's refusal for
 * a pick (null when the pick can be confirmed).
 */
export type FinishPreview = {
  players: { id: string; name: string }[];
  first: number;
  /** 0 when the payout has no 2nd place: then no runner-up is picked. */
  second: number;
  /** Who is 2nd without a pick, when only one player is left: the last one out. */
  lastOut: string | null;
  refusal: (winner: string | null, runnerUp: string | null) => string | null;
};

/** A question the director can be taken straight to, from the left-running banner. */
export type Ask = "finish" | "end";

type Mode = "menu" | "cancel" | "end" | "finish" | "remove" | "delete";

export function EventActions({
  name,
  cancelled,
  canCancel,
  endPreview,
  finishPreview,
  start = "menu",
  moneyHeld,
  unsent,
  published,
  share,
  onCancel,
  onReopen,
  onEndEarly,
  onFinish,
  removeHere,
  deleteEverywhere,
}: {
  name: string;
  cancelled: boolean;
  /** False once a lives tournament is finished: there is nothing left to call off. */
  canCancel: boolean;
  /** Only for a lives tournament under way. */
  endPreview?: EndPreview | null;
  /** Only for a lives tournament under way. */
  finishPreview?: FinishPreview | null;
  /** The question to open with, when the director came from the left-running banner. */
  start?: Mode | Ask;
  /** Dollars the director has recorded as taken, to settle by hand if the event goes. */
  moneyHeld: number;
  /** Changes on this phone the database doesn't have yet. */
  unsent: boolean;
  /** Whether the database has ever had this event. */
  published: boolean;
  share: (which: ShareLink) => void;
  onCancel: (reason: string) => boolean;
  /** False when the change didn't go through. */
  onReopen: () => unknown;
  onEndEarly: (reason: string) => boolean;
  onFinish?: (winner: string, runnerUp: string | null, note: string) => boolean;
  removeHere: () => void;
  deleteEverywhere: () => Promise<boolean>;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>(start);
  const [reason, setReason] = useState("");
  const [winner, setWinner] = useState<string | null>(null);
  const [runnerUp, setRunnerUp] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [deleting, setDeleting] = useState(false);
  const onlyHere = !cloudEnabled || !published;
  // The menu button that opened each question, so "Keep it" can hand the
  // keyboard focus back to it instead of dropping it at the top of the page.
  const openers = useRef<Partial<Record<Mode, HTMLButtonElement | null>>>({});
  const refocus = useRef<Mode | null>(null);
  useEffect(() => {
    if (mode !== "menu" || !refocus.current) return;
    openers.current[refocus.current]?.focus();
    refocus.current = null;
  }, [mode]);

  const open = (m: Mode) => {
    setReason("");
    setTyped("");
    setWinner(null);
    setRunnerUp(null);
    setMode(m);
  };
  /** Back to the menu after a change went through, focus on what changed. */
  const done = () => {
    setMode("menu");
    focusWhatChanged();
  };
  /** Back to the menu without doing anything, focus on the button that asked. */
  const keep = () => {
    refocus.current = mode;
    setMode("menu");
  };

  if (mode === "cancel") {
    return (
      <ConfirmCard label="Cancel the event" heading={`Cancel ${name}?`}>
        <p className="small">
          Players see that it&apos;s cancelled on the live page, the board and the sign-up page, and sign-ups close.
          Nothing is deleted, and you can reopen it.
        </p>
        <ReasonField value={reason} onChange={setReason} label="Reason, shown to players (optional)" />
        <div className="confirm">
          <button
            className="btn danger"
            onClick={() => {
              if (onCancel(reason)) done();
            }}
          >
            Yes, cancel it
          </button>
          <button className="btn" onClick={keep}>
            Keep it
          </button>
        </div>
      </ConfirmCard>
    );
  }

  if (mode === "end" && endPreview) {
    const { names, prize, each, leftover } = endPreview;
    return (
      <ConfirmCard label="End the tournament early" heading={`End ${name} now?`}>
        <p className="small">
          The {names.length} players still in share first place: {namesList(names)}. Matches still on a table or waiting
          aren&apos;t played.
        </p>
        <div className="money big">
          <span>Each gets</span>
          <b>${each}</b>
        </div>
        <p className="small muted">
          ${prize} prize split {names.length} ways.
          {leftover > 0 ? ` $${leftover} doesn't split evenly. Settle it with them yourself.` : ""}
        </p>
        <ReasonField value={reason} onChange={setReason} label="Reason, shown to players (optional)" />
        <div className="confirm">
          <button
            className="btn primary"
            onClick={() => {
              if (onEndEarly(reason)) done();
            }}
          >
            End it now
          </button>
          <button className="btn" onClick={keep}>
            Keep playing
          </button>
        </div>
        <p className="small muted">Undo takes it back if you tap this by mistake.</p>
      </ConfirmCard>
    );
  }

  if (mode === "finish" && finishPreview && onFinish) {
    const { players, first, second, lastOut } = finishPreview;
    const only = players.length === 1 ? players[0] : null;
    const pickWinner = only ? only.id : winner;
    const pickRunnerUp = only || second === 0 ? null : runnerUp;
    const refusal = finishPreview.refusal(pickWinner, pickRunnerUp);
    // Nothing picked yet isn't a mistake to point out; a pick that can't stand is.
    const untouched = !only && winner == null && runnerUp == null;
    return (
      <ConfirmCard label="Finish the tournament" heading={`Finish ${name}?`}>
        {only ? (
          <p className="small">
            {only.name} is the only player still in, so they win ${first}.
            {second > 0 && lastOut ? ` ${lastOut}, the last one out, is runner-up and gets $${second}.` : ""}
          </p>
        ) : (
          <>
            <p className="small">Pick who won at the hall. Matches still on a table or waiting aren&apos;t played.</p>
            <label className="field">
              <span>Winner, 1st place (${first})</span>
              <select className="input" value={winner ?? ""} onChange={(e) => setWinner(e.target.value || null)}>
                <option value="">Pick the winner</option>
                {players.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            {second > 0 && (
              <label className="field">
                <span>Runner-up, 2nd place (${second})</span>
                <select className="input" value={runnerUp ?? ""} onChange={(e) => setRunnerUp(e.target.value || null)}>
                  <option value="">Pick the runner-up</option>
                  {players.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </>
        )}
        <ReasonField value={reason} onChange={setReason} label="Note, shown to players (optional)" placeholder="Final played at the bar, not entered" />
        {refusal && !untouched && (
          <p className="small" role="alert" style={{ color: "var(--warn)", fontWeight: 600 }}>
            {refusal}.
          </p>
        )}
        <div className="confirm">
          <button
            className="btn primary"
            disabled={refusal != null || pickWinner == null}
            onClick={() => {
              if (pickWinner && onFinish(pickWinner, pickRunnerUp, reason)) done();
            }}
          >
            Finish it
          </button>
          <button className="btn" onClick={keep}>
            Keep playing
          </button>
        </div>
        <p className="small muted">Undo takes it back if you tap this by mistake.</p>
      </ConfirmCard>
    );
  }

  if (mode === "remove") {
    return (
      <ConfirmCard label="Remove from this phone" heading={`Remove ${name} from this phone?`}>
        {onlyHere ? (
          <p className="small" style={{ color: "var(--warn)", fontWeight: 600 }}>
            This event is only on this phone. Removing it here loses it for good.
          </p>
        ) : (
          <p className="small">
            It stays online: players&apos; links keep working, and the director link opens it again on any phone. Copy
            that link first if you don&apos;t have it.
          </p>
        )}
        {unsent && !onlyHere && (
          <p className="small" style={{ color: "var(--warn)", fontWeight: 600 }}>
            Your latest changes haven&apos;t reached the server yet. Removing it now loses them.
          </p>
        )}
        {!onlyHere && (
          <button className="btn" onClick={() => share("director")}>
            Copy director link
          </button>
        )}
        <div className="confirm">
          <button
            className="btn danger"
            onClick={() => {
              removeHere();
              leave(router, `${name} was removed from this phone.`);
            }}
          >
            Remove from this phone
          </button>
          <button className="btn" onClick={keep}>
            Keep it
          </button>
        </div>
      </ConfirmCard>
    );
  }

  if (mode === "delete") {
    const ready = confirmsDelete(name, typed);
    return (
      <ConfirmCard label="Delete the event" heading={`Delete ${name} for everyone?`}>
        <p className="small">
          This takes down the live page, the board and the sign-up link, and deletes every sign-up with the names, phone
          numbers and emails players gave. It can&apos;t be undone.
        </p>
        {moneyHeld > 0 && (
          <p className="small" style={{ color: "var(--warn)", fontWeight: 600 }}>
            You&apos;ve recorded ${moneyHeld} taken. Runout doesn&apos;t refund anyone, so settle that with players yourself.
          </p>
        )}
        {unsent && !onlyHere && <p className="small muted">Changes not sent yet are deleted with it.</p>}
        {!cancelled && canCancel && <p className="small muted">If you might run it later, cancel it instead.</p>}
        <label className="field">
          <span>Type the event name to confirm: {name}</span>
          <input
            className="input"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
          />
        </label>
        <div className="confirm">
          <button
            className="btn danger"
            disabled={!ready || deleting}
            onClick={async () => {
              setDeleting(true);
              const done = await deleteEverywhere();
              if (done) leave(router, `${name} was deleted.`);
              else setDeleting(false);
            }}
          >
            {deleting ? "Deleting" : "Delete forever"}
          </button>
          <button className="btn" onClick={keep} disabled={deleting}>
            Keep it
          </button>
        </div>
      </ConfirmCard>
    );
  }

  return (
    <section className="stack" aria-label="This event" style={{ gap: 8 }}>
      <span className="label muted">This event</span>
      {cancelled ? (
        <button className="btn" onClick={() => reopenAndFocus(onReopen)}>
          Reopen the event
        </button>
      ) : (
        <>
          {finishPreview && onFinish && (
            <button className="btn" ref={(b) => void (openers.current.finish = b)} onClick={() => open("finish")}>
              Finish the tournament
            </button>
          )}
          {endPreview && (
            <button className="btn" ref={(b) => void (openers.current.end = b)} onClick={() => open("end")}>
              End early
            </button>
          )}
          {canCancel && (
            <button className="btn" ref={(b) => void (openers.current.cancel = b)} onClick={() => open("cancel")}>
              Cancel the event
            </button>
          )}
        </>
      )}
      <button className="btn" ref={(b) => void (openers.current.remove = b)} onClick={() => open("remove")}>
        Remove from this phone
      </button>
      <button className="btn danger" ref={(b) => void (openers.current.delete = b)} onClick={() => open("delete")}>
        Delete the event
      </button>
    </section>
  );
}

/**
 * A question before a step that matters. Its heading takes the keyboard focus
 * when it opens: the button that opened it is gone, and focus would otherwise
 * drop to the top of the page. The whole card is then scrolled into view, so
 * its buttons show above the tab bar (the page's scroll-padding-bottom keeps
 * the bar's height clear).
 */
function ConfirmCard({ label, heading, children }: { label: string; heading: string; children: ReactNode }) {
  const box = useRef<HTMLElement>(null);
  const title = useRef<HTMLSpanElement>(null);
  useEffect(() => showQuestion(box.current, title.current), []);
  return (
    <section className="card" aria-label={label} ref={box}>
      <span className="label" ref={title} tabIndex={-1}>
        {heading}
      </span>
      {children}
    </section>
  );
}

/** Focus a question's heading and bring the whole question into view. */
export function showQuestion(box: HTMLElement | null, title: HTMLElement | null) {
  title?.focus({ preventScroll: true });
  box?.scrollIntoView({ block: "nearest" });
}

function ReasonField({
  value,
  onChange,
  label,
  placeholder = "Venue lost power",
}: {
  value: string;
  onChange: (s: string) => void;
  label: string;
  placeholder?: string;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        className="input"
        value={value}
        maxLength={REASON_MAX}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete="off"
      />
    </label>
  );
}
