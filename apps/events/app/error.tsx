"use client";

import * as Sentry from "@sentry/nextjs";
import Link from "next/link";
import { useEffect } from "react";

export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
    Sentry.captureException(error);
  }, [error]);

  return (
    <main className="app">
      <div className="content" style={{ justifyContent: "center" }}>
        <h1 className="title">Something broke</h1>
        <p className="muted">
          Your tournament is safe. It is saved on this device after every change, so nothing you entered is lost.
        </p>
        <button className="btn primary" onClick={() => retry()}>
          Try again
        </button>
        <Link className="btn" href="/">
          Back to start
        </Link>
      </div>
    </main>
  );
}
