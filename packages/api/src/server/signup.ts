// The public sign-up's use cases (logic migration slice 3B): the summary
// anyone sees, and a sign-up. Check the input, then, with the event's sign-up
// settings locked, ask the rule what to do and write exactly that. No HTTP
// here (handle.ts maps the outcome to a response) and no rule here
// (packages/domain/src/signup.ts: checkSignup, cleanSignup, decideSignup).

import { checkSignup, cleanSignup, decideSignup, hasStarted, refusalMessage } from "@runout/domain/signup";
import type { LimitCheck, Store } from "@runout/db/server";
import type { SignupBody, SignupReply, SignupSummary } from "../contract.ts";
import { OverLimit, type RateLimited } from "./limits.ts";

/**
 * The limits a sign-up is counted against (limits.ts, signupLimits): the
 * check to run, with its clean-up, and the rule that judges its counts.
 */
export type SignupLimits = { check: LimitCheck; judge(counts: number[]): RateLimited | null };

export type SignupInput = { id: string; player: SignupBody; limits?: SignupLimits };

export type SignupOutcome =
  | { ok: true; reply: SignupReply }
  | { ok: false; code: "invalid"; message: string; problems: string[] }
  | { ok: false; code: "refused"; message: string }
  | { ok: false; code: "rate-limited"; message: string; retryAfter: number };

/**
 * The summary anyone with the register link sees, as signup_info answers it,
 * or null when the event takes no sign-ups (or does not exist). Names only.
 */
export async function signupSummary(store: Store, id: string): Promise<SignupSummary | null> {
  const row = await store.readSignupSummary(id);
  if (!row) return null;
  // Exactly signup_info's fields, built one by one, so nothing else read can slip into the answer.
  return {
    open: row.open,
    cap: row.cap,
    name: row.name as string,
    date: row.date as string,
    entryFee: row.entryFee as number,
    started: hasStarted(row.status),
    confirmed: row.confirmed,
    waitlisted: row.waitlisted,
  };
}

/** The words a sign-up refused by its own checks is answered with: every problem, as @runout/api's action has always joined them. */
export const problemsMessage = (problems: string[]) => `${problems.join(". ")}.`;

export async function signUp(store: Store, input: SignupInput): Promise<SignupOutcome> {
  const problems = checkSignup(input.player);
  if (problems.length > 0) return { ok: false, code: "invalid", message: problemsMessage(problems), problems };
  const person = cleanSignup(input.player);

  // Every sign-up that reaches the database is counted, inside its own
  // transaction and before the event is locked, so a sign-up over a limit
  // waits on nobody, and its counts are rolled back with it (OverLimit): a
  // refused try never uses up the caller's hour.
  const limits = input.limits;
  const beforeLock = limits
    ? async (limit: (check: LimitCheck) => Promise<{ counts: number[] }>) => {
        const refused = limits.judge((await limit(limits.check)).counts);
        if (refused) throw new OverLimit(refused);
      }
    : undefined;

  try {
    return await store.withSignupLocked<SignupOutcome>(
      input.id,
      person.phoneKey,
      async (row, write) => {
        const decision = decideSignup(row);
        switch (decision.kind) {
          case "refused":
            return { ok: false, code: "refused", message: refusalMessage(decision.refusal) };
          case "listed":
            return { ok: true, reply: { status: "listed" } };
          case "join":
            if (decision.returning && row.existing) await write.rejoin(row.existing.id, person, decision.status);
            else await write.add(person, decision.status);
            return { ok: true, reply: { status: decision.status } };
        }
      },
      beforeLock,
    );
  } catch (e) {
    if (e instanceof OverLimit) return { ok: false, code: "rate-limited", ...e.refused };
    throw e;
  }
}
