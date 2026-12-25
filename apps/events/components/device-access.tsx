"use client";

// "Your events on other devices", on the account page (docs/decisions/0041-get-my-events-back.md).
// Get my events back: this browser gets its own keys for everything the account owns. Link this
// browser's events: what this browser holds the keys for joins the account. Your devices: where
// the account got its events back, each removable (its keys stop working at once).

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { accessClient } from "@runout/api/access-client";
import type { AccessReply, DeviceView, RecoveredThing } from "@runout/api/access-contract";
import { browserDeps } from "@/lib/device-access-browser";
import { DEVICE_ID, deviceName, linkAll, linkOne, openPath, OTHER_WARNING, ownedLine, recoverHere, type Other } from "@/lib/device-access";

const KIND_WORD: Record<RecoveredThing["kind"], string> = { event: "Event", league: "League", team: "Team" };

function when(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

export function DeviceAccess({ token }: { token: string }) {
  const [list, setList] = useState<AccessReply | null>(null);
  const [got, setGot] = useState<RecoveredThing[]>([]);
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [here, setHere] = useState<string | null>(null);
  const [others, setOthers] = useState<Other[]>([]);
  const [off, setOff] = useState(false);
  // One step at a time: a second tap before the first answers would make the first answer's keys useless.
  const running = useRef(false);

  const reload = useCallback(async () => {
    const r = await accessClient(token).list();
    if (r.ok) setList(r.data);
    else if (r.code === "use-legacy") setOff(true);
    else setSaid(r.message);
  }, [token]);

  useEffect(() => {
    const t = setTimeout(() => {
      void reload();
      try {
        setHere(window.localStorage.getItem(DEVICE_ID));
      } catch {
        setHere(null);
      }
    }, 0);
    return () => clearTimeout(t);
  }, [reload]);

  const run = async (step: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setSaid("");
    try {
      await step();
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  const getBack = () =>
    run(async () => {
      const r = await recoverHere(browserDeps());
      if ("error" in r) return setSaid(r.error);
      setGot([...r.events.filter((e) => e.kept), ...r.leagues, ...r.teams]);
      setSaid(r.message);
      setHere(window.localStorage.getItem(DEVICE_ID));
      await reload();
    });

  const linkHere = () =>
    run(async () => {
      const r = await linkAll(browserDeps());
      setSaid("error" in r ? r.error : r.message);
      setOthers("error" in r ? [] : r.others);
      await reload();
    });

  const linkThis = (o: Other) =>
    run(async () => {
      const r = await linkOne(browserDeps(), o.kind, o.id);
      setSaid(r.message);
      setOthers((all) => all.filter((x) => !(x.kind === o.kind && x.id === o.id)));
      await reload();
    });

  const remove = (d: DeviceView) =>
    run(async () => {
      const r = await accessClient(token).removeDevice(d.id);
      setRemoving(null);
      if (!r.ok) return setSaid(r.message);
      setSaid(d.id === here ? "Removed this browser. Its device keys stopped working; events you made here still work." : "Removed. That device's keys stopped working.");
      await reload();
    });

  if (off) return null;
  return (
    <section className="card stack" aria-labelledby="devices-h">
      <h2 id="devices-h" className="account-h2">Your events on other devices</h2>
      <p className="small muted">
        Events, leagues and teams you make while signed in are linked to your account. On a new phone or browser, sign in and get them back here. People you gave a director link keep exactly what you gave them.
      </p>
      {list && <p className="small">{ownedLine(list.owned)}</p>}
      <div className="btn-row">
        <button className="btn primary" disabled={busy} onClick={() => void getBack()}>
          Get my events back
        </button>
        <button className="btn" disabled={busy} onClick={() => void linkHere()}>
          Link this browser&apos;s events
        </button>
      </div>
      <p className="small" role="status">{said}</p>
      {others.length > 0 && (
        <div className="stack">
          <p className="small">{OTHER_WARNING}</p>
          <ul className="list" aria-label="Held here, not made here">
            {others.map((o) => (
              <li key={`${o.kind}:${o.id}`} className="person account-row">
                <span>{o.name || KIND_WORD[o.kind]}</span>
                <span className="tag">{KIND_WORD[o.kind]}</span>
                <button className="btn small" disabled={busy} onClick={() => void linkThis(o)}>
                  Link {o.name || KIND_WORD[o.kind].toLowerCase()}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {got.length > 0 && (
        <ul className="list" aria-label="Back on this browser">
          {got.map((t) => (
            <li key={`${t.kind}:${t.id}`} className="person account-row">
              <Link href={openPath(t)}>{t.name || KIND_WORD[t.kind]}</Link>
              <span className="tag">{KIND_WORD[t.kind]}</span>
            </li>
          ))}
        </ul>
      )}
      {list && list.devices.length > 0 && (
        <>
          <h3 className="account-h2">Your devices</h3>
          <ul className="list">
            {list.devices.map((d) => (
              <li key={d.id} className="person account-row">
                <span className="small">
                  {deviceName(d, here, "browser")}, added {when(d.createdAt)}, last used {when(d.lastUsedAt)}
                </span>
                {removing === d.id ? (
                  <span className="btn-row" role="group" aria-label={`Remove ${deviceName(d, here, "browser")}? Its keys stop working now.`}>
                    <span className="small">Remove {deviceName(d, here, "browser")}? Its keys stop working now.</span>
                    <button className="btn small danger" disabled={busy} onClick={() => void remove(d)}>
                      Remove
                    </button>
                    <button className="btn small" disabled={busy} onClick={() => setRemoving(null)}>
                      Keep
                    </button>
                  </span>
                ) : (
                  <button className="btn small" disabled={busy} onClick={() => setRemoving(d.id)}>
                    Remove
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
