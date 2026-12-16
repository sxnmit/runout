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

type Mode = "menu" | "cancel" | "end" | "remove" | "delete";

export function EventActions({
  name,
  cancelled,
  canCancel,
  endPreview,
  moneyHeld,
  unsent,
  published,
  share,
  onCancel,
  onReopen,
  onEndEarly,
  removeHere,
  deleteEverywhere,
}: {
  name: string;
  cancelled: boolean;
  /** False once a lives tournament is finished: there is nothing left to call off. */
  canCancel: boolean;
  /** Only for a lives tournament under way. */
  endPreview?: EndPreview | null;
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
  removeHere: () => void;
  deleteEverywhere: () => Promise<boolean>;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("menu");
  const [reason, setReason] = useState("");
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

function ReasonField({ value, onChange, label }: { value: string; onChange: (s: string) => void; label: string }) {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        className="input"
        value={value}
        maxLength={REASON_MAX}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Venue lost power"
        autoComplete="off"
      />
    </label>
  );
}
