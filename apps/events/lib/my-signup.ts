"use client";

// The sign-up this device made for one event, found again by its private code.
// The code comes back from the database when the player signs up, or arrives in
// the private link (/join/<id>#c=<code>) opened on another phone. It is kept in
// this device's storage under the event's id, never in the address bar: a link
// opened here is read once and taken out of the address, as the director key
// should be (#116). Whoever has the code can cancel the sign-up, so it never
// goes anywhere but this device and the database, and whoever uses the device
// next can forget it (#146). The page calls this hook before it loads anything,
// so the code leaves the address bar even when the page then fails to load.

import { useCallback, useEffect, useState } from "react";
import { isSignupCode, signupCodeIn } from "@runout/domain/signup";
import { cancelMySignup, fetchMySignup, type MySignup } from "./signup-api";

const slot = (id: string) => `runout:signup:${id}`;

function readCode(id: string): string | null {
  try {
    const code = localStorage.getItem(slot(id));
    return isSignupCode(code) ? code : null;
  } catch {
    return null;
  }
}

function writeCode(id: string, code: string) {
  try {
    localStorage.setItem(slot(id), code);
  } catch {
    // Storage is full or blocked: the player still has the link to open again.
  }
}

function forgetCode(id: string) {
  try {
    localStorage.removeItem(slot(id));
  } catch {
    // Nothing was stored, so there is nothing to forget.
  }
}

export type Mine =
  /** Not known yet. */
  | { kind: "checking" }
  /** This device has no sign-up for the event. */
  | { kind: "none" }
  /** The sign-up, as the database has it now. */
  | { kind: "found"; code: string; signup: MySignup }
  /** This device has a code, but the database could not be asked just now. */
  | { kind: "unknown"; code: string }
  /** The code in the link, or the one this device kept, matches no sign-up. It has been forgotten. */
  | { kind: "dead" };

/** The sign-up held on this device for event `id`, checked again every `pollMs` while it is on the list. */
export function useMySignup(id: string, pollMs: number) {
  const [mine, setMine] = useState<Mine>({ kind: "checking" });

  const check = useCallback(
    async (code: string) => {
      const result = await fetchMySignup(id, code);
      // The answer counts only while this device still holds that code: it may
      // have been forgotten, or replaced by a new sign-up, while the call was out.
      const still = (now: Mine) => now.kind === "checking" || ((now.kind === "found" || now.kind === "unknown") && now.code === code);
      if (!result.ok) return setMine((now) => (still(now) ? { kind: "unknown", code } : now));
      const signup = result.value;
      if (signup) return setMine((now) => (still(now) ? { kind: "found", code, signup } : now));
      if (readCode(id) === code) forgetCode(id);
      setMine((now) => (still(now) ? { kind: "dead" } : now));
    },
    [id],
  );

  useEffect(() => {
    const hash = window.location.hash;
    const fromLink = signupCodeIn(hash);
    const linkGiven = /(^#|&)c=/.test(hash);
    if (linkGiven) window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    if (fromLink) writeCode(id, fromLink);
    const code = fromLink ?? readCode(id);
    // An effect has to set what it found; checking a code waits on the network.
    const settle = () => {
      if (code) void check(code);
      else setMine(linkGiven ? { kind: "dead" } : { kind: "none" });
    };
    const first = setTimeout(settle, 0);
    return () => clearTimeout(first);
  }, [id, check]);

  // A player on the waiting list sees "You're in" when a spot opens.
  const onList = mine.kind === "found" && mine.signup.status !== "withdrawn";
  const code = mine.kind === "found" || mine.kind === "unknown" ? mine.code : null;
  useEffect(() => {
    if (!code || !onList) return;
    const tick = () => {
      if (!document.hidden) void check(code);
    };
    const timer = setInterval(tick, pollMs);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [code, onList, check, pollMs]);

  /** Keeps the code a new sign-up came with. It replaces any earlier one for this event. */
  const remember = useCallback(
    (newCode: string, signup: MySignup) => {
      writeCode(id, newCode);
      setMine({ kind: "found", code: newCode, signup });
    },
    [id],
  );

  /**
   * Cancels the sign-up. Answers the refusal in plain words, or null when it
   * went through, or when the code turned out dead (a sign-up again on another
   * phone replaced it): then the code is forgotten, as a check would.
   */
  const cancel = useCallback(async (): Promise<string | null> => {
    if (!code) return null;
    const result = await cancelMySignup(id, code);
    if (!result.ok) return result.error;
    if (!result.value) {
      forgetCode(id);
      setMine({ kind: "dead" });
      return null;
    }
    setMine({ kind: "found", code, signup: result.value });
    return null;
  }, [id, code]);

  /** Forgets the sign-up on this device. The private link still opens it. */
  const forget = useCallback(() => {
    forgetCode(id);
    setMine({ kind: "none" });
  }, [id]);

  return { mine, remember, cancel, forget };
}

export type MySignupOnDevice = ReturnType<typeof useMySignup>;
