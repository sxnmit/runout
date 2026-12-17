"use client";

import { useEffect, useState } from "react";
import type { Tournament } from "@runout/domain/engine";
import { csvFile, exportFileName, fargoIdsFrom, gameRows, standingRows, summaryText } from "@/components/results-export";
import { fetchRegistrations } from "@/lib/signup-api";
import { cloudEnabled } from "@/lib/store";

type Ids = { status: "none" | "loading" | "ready" | "failed"; ids: Map<string, string> };

/** Saves text as a file on this device, through a temporary link. */
function download(fileName: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * The director's results: a games list and the standings as spreadsheet files,
 * and a summary to paste in a group chat. Made on this device from the
 * director's own copy. Fargo IDs come from the sign-up list, read once with the
 * director's key; no phone or email is ever in a file.
 */
export function ResultsPanel({ t, directorKey, say }: { t: Tournament; directorKey: string; say: (msg: string) => void }) {
  const fromSignups = t.players.some((p) => p.registrationId);
  const [fargo, setFargo] = useState<Ids>({ status: "none", ids: new Map() });
  const id = t.id;

  // Read once when the panel opens. The games list waits for it, so a file
  // never leaves out an ID only because the list was still on its way.
  useEffect(() => {
    if (!cloudEnabled || !fromSignups) return;
    let live = true;
    const start = setTimeout(() => setFargo((f) => ({ ...f, status: "loading" })), 0);
    void fetchRegistrations(id, directorKey).then((result) => {
      if (!live) return;
      setFargo(result.ok ? { status: "ready", ids: fargoIdsFrom(result.value.registrations) } : { status: "failed", ids: new Map() });
    });
    return () => {
      live = false;
      clearTimeout(start);
    };
  }, [id, directorKey, fromSignups]);

  if (t.status === "setup") return null;

  const summary = summaryText(t);
  const played = gameRows(t, fargo.ids).length - 1;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(summary);
      say("Summary copied");
    } catch {
      say(summary);
    }
  };

  return (
    <section className="card" aria-labelledby="results-title">
      <span id="results-title" className="label">
        Results
      </span>
      <p className="small muted">
        Files are made on this device from your copy. No phone numbers, emails or payments are in them.
      </p>
      <button
        className="btn"
        disabled={fargo.status === "loading"}
        onClick={() => download(exportFileName(t, "games"), csvFile(gameRows(t, fargo.ids)))}
      >
        {fargo.status === "loading" ? "Getting Fargo IDs from sign-ups" : "Download games list (CSV)"}
      </button>
      <p className="small muted">
        {played === 1 ? "1 game" : `${played} games`} so far, in the order played.
        {fargo.status === "failed" && " Sign-ups did not load, so Fargo IDs are blank. Reopen this tab to try again."}
      </p>
      <button className="btn" onClick={() => download(exportFileName(t, "standings"), csvFile(standingRows(t)))}>
        Download standings (CSV)
      </button>
      <button className="btn" onClick={copy}>
        Copy summary
      </button>
      <p className="small" aria-label="Summary to copy">
        {summary}
      </p>
    </section>
  );
}
