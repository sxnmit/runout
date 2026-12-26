// Whether the signed-in account owns or manages a hall (GET /venues), for the Me tab's row to
// the events asking to play at your hall (docs/decisions/0050-event-at-a-hall.md). Read again
// whenever who is signed in changes (lib/sign-in-key.ts), and a reply for an earlier account is
// never used: false until this account's answer is in, and false when it can't be read.
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { myHallsRun } from "@/lib/director/event-hall";
import { signInKey } from "@/lib/sign-in-key";
import { useSession } from "@/lib/use-session";

export function useRunsAHall(): boolean {
  const session = useSession();
  const who = signInKey(session);
  const [got, setGot] = useState<{ who: string; runs: boolean } | null>(null);
  useEffect(() => {
    if (session.status !== "in" || who === null) return;
    let stopped = false;
    const t = setTimeout(() => {
      void myHallsRun(api).then((runs) => {
        if (!stopped) setGot({ who, runs: runs.size > 0 });
      });
    }, 0);
    return () => {
      stopped = true;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [who]);
  return got !== null && got.who === who && got.runs;
}
