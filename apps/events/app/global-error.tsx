"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

// Shown only when the root layout itself fails. Reports the error, then offers a reload.
export default function GlobalError({ error }: { error: unknown }) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", padding: 24 }}>
        <h1>Something broke</h1>
        <p>Your tournament is saved on this device. Reload the page to carry on.</p>
        <button onClick={() => window.location.reload()}>Reload</button>
      </body>
    </html>
  );
}
