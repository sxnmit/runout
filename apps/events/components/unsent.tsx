"use client";

import { useEffect, useSyncExternalStore } from "react";
import { flushStatus, idleStatus, onFlushStatus, startFlush, type FlushStatus } from "@/lib/flush";
import "./save-state.css";

/** Sends this phone's unsent events once per page load (lib/flush.ts). Shows nothing. */
export function FlushUnsent() {
  useEffect(() => startFlush(), []);
  return null;
}

/** Where the launch flush is, for screens that list this phone's events. */
export function useFlushStatus(): FlushStatus {
  return useSyncExternalStore(onFlushStatus, flushStatus, idleStatus);
}

const events = (n: number) => (n === 1 ? "1 event" : `${n} events`);

/** One line about events only on this phone, or nothing when there are none. */
export function UnsentNote({ status }: { status: FlushStatus }) {
  if (status.left === 0) return null;
  if (status.state === "sending") {
    return (
      <p className="save-notice quiet" role="status">
        Sending {events(status.left)} that {status.left === 1 ? "is" : "are"} only on this phone.
      </p>
    );
  }
  if (status.state === "offline") {
    return (
      <p className="save-notice" role="status">
        {status.left === 1 ? "1 event is only on this phone. It" : `${status.left} events are only on this phone. They`} will be sent when the connection is back.
      </p>
    );
  }
  return (
    <p className="save-notice" role="status">
      {status.left === 1 ? "1 event could not be sent." : `${status.left} events could not be sent.`} Open the ones marked Not sent to see why.
    </p>
  );
}
