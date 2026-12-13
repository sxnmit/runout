"use client";

import Link from "next/link";
import { Logo } from "@/components/ui";
import type { Sync } from "@/lib/use-event";

const SYNC_LABEL: Record<Sync, string> = {
  local: "On this device",
  saving: "Saving",
  live: "Live",
  offline: "Saved offline",
  unsaved: "Not saved",
};

/** Header, tab bar and toast shared by every director screen. */
export function DirectorShell<Tab extends string>({
  sync,
  canUndo,
  onUndo,
  onShare,
  shareLabel,
  tabs,
  tab,
  onTab,
  toast,
  children,
}: {
  sync: Sync;
  canUndo: boolean;
  onUndo: () => void;
  onShare: () => void;
  shareLabel: string;
  tabs: { id: Tab; label: string }[];
  tab: Tab;
  onTab: (t: Tab) => void;
  toast: string | null;
  children: React.ReactNode;
}) {
  return (
    <main className="app">
      <header className="top">
        <Logo />
        <div className="top-actions">
          <span className={`live-dot${sync === "live" ? "" : sync === "unsaved" ? " warn" : " off"}`}>{SYNC_LABEL[sync]}</span>
          <button className="icon-btn" onClick={onUndo} disabled={!canUndo}>
            Undo
          </button>
          <button className="icon-btn" onClick={onShare} aria-label={shareLabel}>
            Share
          </button>
        </div>
      </header>
      <div className="content">{children}</div>
      <nav className="tabs" aria-label="Sections">
        {tabs.map((x) => (
          <button key={x.id} onClick={() => onTab(x.id)} aria-current={tab === x.id ? "page" : undefined}>
            {x.label}
          </button>
        ))}
      </nav>
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </main>
  );
}

/** Shown when the event is not on this device, or the link is for the other kind of event. */
export function EventUnavailable({ status, fixHref }: { status: "missing" | "wrong-kind"; fixHref?: string }) {
  return (
    <main className="app">
      <header className="top">
        <Logo />
      </header>
      <div className="content">
        <p className="empty">
          {status === "missing"
            ? "This event isn't saved on this device. Open it on the phone that created it, or use the director link."
            : "This link opens a different kind of event."}
        </p>
        {status === "wrong-kind" && fixHref ? (
          <Link className="btn primary" href={fixHref}>
            Open it the right way
          </Link>
        ) : (
          <Link className="btn" href="/">
            Back to start
          </Link>
        )}
      </div>
    </main>
  );
}
