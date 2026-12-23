// One read for a league screen: loading, the answer or why it failed, and a way to read again.
// A screen that closes, or reads again, before the answer comes ignores the late one.

import { useCallback, useEffect, useRef, useState } from "react";

export type Load<T> = { state: "loading" } | { state: "ready"; data: T } | { state: "failed"; message: string; code: string };

type Answer<T> = { ok: true; data: T } | { ok: false; message: string; code: string };

export function useLoad<T>(read: () => Promise<Answer<T>>, keys: readonly unknown[]): { load: Load<T>; again: () => void } {
  const [load, setLoad] = useState<Load<T>>({ state: "loading" });
  const [round, setRound] = useState(0);
  const latest = useRef(read);
  useEffect(() => {
    latest.current = read;
  });
  useEffect(() => {
    let stopped = false;
    latest.current().then(
      (a) => {
        if (!stopped) setLoad(a.ok ? { state: "ready", data: a.data } : { state: "failed", message: a.message, code: a.code });
      },
      () => {
        if (!stopped) setLoad({ state: "failed", message: "Something went wrong. Try again in a moment.", code: "bad-reply" });
      },
    );
    return () => {
      stopped = true;
    };
    // keys name what the read depends on; round is a read again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [round, ...keys]);
  const again = useCallback(() => setRound((r) => r + 1), []);
  return { load, again };
}
