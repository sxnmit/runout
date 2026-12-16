"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Logo, ThemeToggle } from "@runout/ui";
import type { MyState } from "@runout/domain/my-signups";
import { formatDate } from "@/components/ui";
import { useHydrated } from "@/lib/hydrated";
import { readMySignups, type MySignupEntry } from "@/lib/my-signups";
import { useMySignups, type CheckProblem } from "@/lib/use-my-signups";

const PRIVACY = "This list lives only on this device. Runout doesn't keep it anywhere else. Removing an event here doesn't cancel your spot: ask the host for that.";

type Tone = "ok" | "accent" | "warn" | "quiet";

/** The pill and the sentence under it for one state. Public wording: sunny-review. */
function describe(state: MyState | undefined): { pill: string; tone: Tone; detail: string } {
  if (!state) return { pill: "Not checked yet", tone: "quiet", detail: "This device hasn't been able to check this event yet." };
  switch (state.kind) {
    case "gone":
      return { pill: "Event deleted", tone: "warn", detail: "This event isn't on Runout any more. The host may have deleted it." };
    case "finished":
      return { pill: "Finished", tone: "quiet", detail: "This event is over. The live view has the results." };
    case "in":
      return {
        pill: "You're in",
        tone: "ok",
        detail:
          state.phase === "started"
            ? "The tournament has started."
            : state.phase === "closed"
              ? "Sign-ups are closed. Your spot is held."
              : "Your spot is held. Pay the host when you arrive.",
      };
    case "waiting":
      return {
        pill: "Waiting list",
        tone: "accent",
        detail:
          state.phase === "started"
            ? "The tournament started before a spot opened. Ask the host if you still hope to play."
            : `${state.waiting} waiting. Your place in line isn't shown yet. The host will contact you if a spot opens up.`,
      };
    case "listed":
      return {
        pill: "On the list",
        tone: "quiet",
        detail: "Your phone number was already signed up for this event. Ask the host if you're not sure about your spot.",
      };
    case "off":
      return {
        pill: "Not confirmed",
        tone: "warn",
        detail: "Your name isn't on the confirmed list now. The host may have moved you to the waiting list or taken you off. Ask the host if that's a surprise.",
      };
  }
}

function checkedAt(ms: number): string {
  const d = new Date(ms);
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}, ${time}`;
}

const PROBLEM: Record<Exclude<CheckProblem, null>, string> = {
  offline: "You're offline. This shows what this device saw last.",
  unreachable: "Couldn't reach Runout just now. This shows what this device saw last. It will try again.",
};

/** The "My sign-ups" page: every event this device signed up for, newest first. */
export default function MySignups() {
  const hydrated = useHydrated();
  const { entries, failed, problem, remove, removeAll } = useMySignups();
  const [asking, setAsking] = useState<string | null>(null);

  return (
    <main className="app wide">
      <header className="top">
        <Logo />
        <div className="top-actions">
          <ThemeToggle />
        </div>
      </header>
      <div className="content">
        <div className="stack" style={{ gap: 2 }}>
          <span className="eyebrow">Events you signed up for on this device</span>
          <h1 className="title">My sign-ups</h1>
        </div>
        {!hydrated ? (
          <p className="empty">Loading</p>
        ) : entries.length === 0 ? (
          <div className="card stack my-empty">
            <h2 className="my-empty-title">No sign-ups on this device yet</h2>
            <p className="muted">Open the sign-up link your host shared and sign up. The event shows up here, with whether you&apos;re in or waiting.</p>
          </div>
        ) : (
          <>
            {problem && (
              <p className="banner" role="status">
                {PROBLEM[problem]}
              </p>
            )}
            <ul className="list my-list" aria-label="Your sign-ups">
              {entries.map((e) => (
                <Row
                  key={e.eventId}
                  entry={e}
                  stale={failed.has(e.eventId) || problem === "offline"}
                  asking={asking === e.eventId}
                  onAsk={() => setAsking(e.eventId)}
                  onKeep={() => setAsking(null)}
                  onRemove={() => {
                    setAsking(null);
                    remove(e.eventId);
                  }}
                />
              ))}
            </ul>
            <RemoveAll
              count={entries.length}
              asking={asking === "all"}
              onAsk={() => setAsking("all")}
              onKeep={() => setAsking(null)}
              onRemove={() => {
                setAsking(null);
                removeAll();
              }}
            />
          </>
        )}
        <p className="small muted my-privacy">{PRIVACY}</p>
      </div>
    </main>
  );
}

type Ask = { asking: boolean; onAsk: () => void; onKeep: () => void; onRemove: () => void };

/** Asks before removing, in place, with focus on the question so a screen reader hears it. */
function Confirm({ question, yes, onKeep, onRemove }: { question: string; yes: string; onKeep: () => void; onRemove: () => void }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div className="my-confirm stack" role="group" aria-label={question}>
      <p ref={ref} tabIndex={-1} className="small">
        {question}
      </p>
      <div className="person-actions">
        <button type="button" className="btn small danger" onClick={onRemove}>
          {yes}
        </button>
        <button type="button" className="btn small" onClick={onKeep}>
          Keep
        </button>
      </div>
    </div>
  );
}

function Row({ entry, stale, asking, onAsk, onKeep, onRemove }: { entry: MySignupEntry; stale: boolean } & Ask) {
  const state = entry.last?.state;
  const { pill, tone, detail } = describe(state);
  const gone = state?.kind === "gone";
  const title = entry.eventName || "Pool tournament";
  const meta = [entry.eventDate && formatDate(entry.eventDate), `Signed up as ${entry.name}`].filter(Boolean).join(" · ");
  return (
    <li className="person my-row">
      <div className="person-top">
        <strong className="my-event">{title}</strong>
        <span className={`pill ${tone}`}>{pill}</span>
      </div>
      <span className="small muted">{meta}</span>
      <span className="small">{detail}</span>
      {stale && entry.last && <span className="small muted">Last checked {checkedAt(entry.last.checkedAt)}</span>}
      {asking ? (
        <Confirm question={`Remove ${title} from this device? You stay signed up.`} yes="Remove" onKeep={onKeep} onRemove={onRemove} />
      ) : (
        <div className="person-actions my-actions">
          {gone ? (
            <button type="button" className="btn small" onClick={onAsk}>
              Remove from this device
            </button>
          ) : (
            <>
              <Link className="btn small" href={`/live/${entry.eventId}`}>
                Live view
              </Link>
              <Link className="btn small" href={`/join/${entry.eventId}`}>
                Sign-up page
              </Link>
              <button type="button" className="link-btn" onClick={onAsk} aria-label={`Remove ${title} from this device`}>
                Remove from this device
              </button>
            </>
          )}
        </div>
      )}
    </li>
  );
}

function RemoveAll({ count, asking, onAsk, onKeep, onRemove }: { count: number } & Ask) {
  if (count < 2) return null;
  return asking ? (
    <Confirm question={`Remove all ${count} events from this device? You stay signed up for each one.`} yes="Remove all" onKeep={onKeep} onRemove={onRemove} />
  ) : (
    <button type="button" className="link-btn" onClick={onAsk}>
      Remove all from this device
    </button>
  );
}

/**
 * The header's way to "My sign-ups". `always`: show it even with nothing
 * stored (the home and sign-up pages); elsewhere only once this device has a
 * sign-up, so a spectator's header stays as it was.
 */
export function MySignupsLink({ always = false }: { always?: boolean }) {
  const hydrated = useHydrated();
  if (!always && !(hydrated && readMySignups().length > 0)) return null;
  return (
    <Link href="/me" className="icon-btn">
      My sign-ups
    </Link>
  );
}
