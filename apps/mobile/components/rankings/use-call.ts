// Runs one server read for a screen, keyed by what it was asked for, so a reply for an old
// key (a filter the person has already changed) is never shown. Stops the call when the
// screen closes or the key changes. Try again runs it once more.
import { useCallback, useEffect, useState } from "react";
import type { ApiCall } from "@/lib/api";

export function useCall<T>(key: string, run: (signal: AbortSignal) => Promise<ApiCall<T>>) {
  const [answer, setAnswer] = useState<{ key: string; tries: number; call: ApiCall<T> } | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    const ask = new AbortController();
    run(ask.signal).then((call) => {
      if (!ask.signal.aborted) setAnswer({ key, tries, call });
    });
    return () => ask.abort();
    // `run` is rebuilt each render; the key says when the question changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tries]);
  const retry = useCallback(() => setTries((n) => n + 1), []);
  // While a retry is out, the old failure stays up (with its button busy) instead of a blank.
  const call = answer?.key === key ? answer.call : null;
  const busy = answer === null || answer.key !== key || answer.tries !== tries;
  return { call, retry, busy };
}
