// The tools the server offers, one per @runout/api action. Each passes its
// arguments to the action as given: the actions check their input at run time
// and the database checks the director key again, so these never decide who
// may do what. Tools with no key in their schema only read public data, or do
// what anyone with a register link may do.

import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import {
  addPlayer,
  addRegistrations,
  cancelEvent,
  cancelSignup,
  createEvent,
  deleteEvent,
  endEarly,
  loadEvent,
  loadRegistrations,
  mySignup,
  readPublicEvent,
  registerPlayer,
  reopenEvent,
  reportResult,
  setRegistrationStatus,
  setSignup,
  signupInfo,
  startEvent,
  type Db,
  type EventRef,
  type NewEvent,
  type Result,
} from "@runout/api";

type Args = Record<string, unknown>;

export type RunoutTool = Tool & { run: (db: Db, args: Args) => Promise<Result<unknown>> };

const id = { type: "string", description: "The event id, as in its live link /live/<id>." };
const key = { type: "string", description: "The director key for this event. Keep it private: whoever has it can change the event." };
const ref = { id, key };
const code = {
  type: "string",
  description: "The private code a sign-up came with (the part after #c= in its link). Whoever has it can cancel that sign-up: keep it private.",
};

const object = (properties: Record<string, object>, required: string[] = []): Tool["inputSchema"] => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

const reads = { readOnlyHint: true, openWorldHint: false };
const writes = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const reason = { type: "string", description: "Optional, shown to players. At most 140 characters." };

export const TOOLS: RunoutTool[] = [
  {
    name: "read_public_event",
    description: "The public copy of an event, as the live view and board show it: players, lives, matches, tables and payouts. No key needed.",
    inputSchema: object({ id }, ["id"]),
    annotations: reads,
    run: (db, args) => readPublicEvent(db, args as { id: string }),
  },
  {
    name: "signup_info",
    description: "Whether an event takes sign-ups, its spots, and the names of confirmed players. Null when it does not take sign-ups. No key needed.",
    inputSchema: object({ id }, ["id"]),
    annotations: reads,
    run: (db, args) => signupInfo(db, args as { id: string }),
  },
  {
    name: "register_player",
    description:
      "Signs a player up for an event, as the public register page does. Answers confirmed or waitlisted with the sign-up's private code (give it only to the player: it cancels the sign-up), or listed, with no code, when that phone was already on the list (privateLinks: true means that earlier sign-up came with its own private link; otherwise only the host can change it). No key needed.",
    inputSchema: object(
      {
        id,
        name: { type: "string" },
        phone: { type: "string" },
        email: { type: "string", description: "Leave out when not given." },
        fargoId: { type: "string", description: "Leave out when not given." },
        fargoRating: { type: ["integer", "null"], description: "Leave out when not given." },
        skill: { type: ["integer", "null"], description: "Skill level, for events that ask for one. Leave out when not given." },
      },
      ["id", "name", "phone"],
    ),
    annotations: writes,
    // The action wants every field, blank or null when not given; an assistant
    // leaves out what the player did not say.
    run: (db, { id, name, phone, email, fargoId, fargoRating, skill }) =>
      registerPlayer(db, {
        id,
        player: { name, phone, email: email ?? "", fargoId: fargoId ?? "", fargoRating: fargoRating ?? null, skill: skill ?? null },
      } as Parameters<typeof registerPlayer>[1]),
  },
  {
    name: "my_signup",
    description: "The sign-up a private code belongs to: the name and its status. Null when the code matches no sign-up for this event. Needs the code, not the key.",
    inputSchema: object({ id, code }, ["id", "code"]),
    annotations: reads,
    run: (db, args) => mySignup(db, args as { id: string; code: string }),
  },
  {
    name: "cancel_signup",
    description:
      "Cancels the sign-up a private code belongs to, for the player who holds it, and brings in the next person on the waiting list. Refused once the tournament has started. Needs the code, not the key.",
    inputSchema: object({ id, code }, ["id", "code"]),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    run: (db, args) => cancelSignup(db, args as { id: string; code: string }),
  },
  {
    name: "create_event",
    description:
      "Creates a lives tournament. Money is whole dollars. The answer carries the new event's director key, the only way to change it afterwards: give it to the director and keep it private.",
    inputSchema: object({
      name: { type: "string" },
      date: { type: "string", description: "YYYY-MM-DD" },
      entryFee: { type: "integer", description: "Whole dollars per player." },
      houseFee: { type: "integer", description: "Whole dollars per player kept by the house." },
      firstPct: { type: "integer", description: "First place's share of the pot, 50 to 100." },
      tables: { type: "integer" },
    }),
    annotations: writes,
    run: (db, args) => createEvent(db, args as NewEvent),
  },
  {
    name: "load_event",
    description: "The director's full copy of an event and its revision. Needs the key.",
    inputSchema: object(ref, ["id", "key"]),
    annotations: reads,
    run: (db, args) => loadEvent(db, args as EventRef),
  },
  {
    name: "add_player",
    description:
      "Adds a player by hand. Lives come from the Fargo rating unless given. A name already on the player list (case, spaces and look-alike letters aside) is refused unless a note tells the two apart. Needs the key.",
    inputSchema: object(
      {
        ...ref,
        name: { type: "string" },
        note: { type: "string", description: "Tells two players with the same name apart, shown after the name: Alex Smith (blue shirt)." },
        rating: { type: ["integer", "null"], description: "Fargo rating, 100 to 999." },
        lives: { type: "integer", description: "1 to 9. Needed when there is no rating." },
        paid: { type: "boolean" },
      },
      ["id", "key", "name"],
    ),
    annotations: writes,
    run: (db, args) => addPlayer(db, args as Parameters<typeof addPlayer>[1]),
  },
  {
    name: "add_registrations",
    description:
      "Adds every confirmed sign-up that is not in the player list yet. If one has a name already on the list, nothing is added until notes gives it a note. Needs the key.",
    inputSchema: object(
      {
        ...ref,
        notes: {
          type: "object",
          additionalProperties: { type: "string" },
          description: "A note by sign-up id, for a sign-up whose name is already on the player list: Alex Smith (blue shirt).",
        },
      },
      ["id", "key"],
    ),
    annotations: { ...writes, idempotentHint: true },
    run: (db, args) => addRegistrations(db, args as Parameters<typeof addRegistrations>[1]),
  },
  {
    name: "start_event",
    description: "Starts the tournament and draws the first round. Players can still be added afterwards but never removed. Needs the key.",
    inputSchema: object(ref, ["id", "key"]),
    annotations: writes,
    run: (db, args) => startEvent(db, args as EventRef),
  },
  {
    name: "report_result",
    description:
      "Records who won a match. The loser loses a life; when the round is over the next one is drawn, and the last player with a life wins. Needs the key.",
    inputSchema: object(
      {
        ...ref,
        matchId: { type: "string", description: "The match's id, from load_event." },
        winnerId: { type: "string", description: "The winning player's id, one of the two in the match." },
      },
      ["id", "key", "matchId", "winnerId"],
    ),
    annotations: writes,
    run: (db, args) => reportResult(db, args as Parameters<typeof reportResult>[1]),
  },
  {
    name: "set_signup",
    description: "Opens or closes sign-ups and sets the number of spots (null for no limit). Needs the key.",
    inputSchema: object(
      { ...ref, open: { type: "boolean" }, cap: { type: ["integer", "null"], description: "1 to 200, or null for no limit." } },
      ["id", "key", "open", "cap"],
    ),
    annotations: { ...writes, idempotentHint: true },
    run: (db, args) => setSignup(db, args as Parameters<typeof setSignup>[1]),
  },
  {
    name: "load_registrations",
    description: "Every sign-up for the event with phone, email and Fargo ID. Private: needs the key.",
    inputSchema: object(ref, ["id", "key"]),
    annotations: reads,
    run: (db, args) => loadRegistrations(db, args as EventRef),
  },
  {
    name: "set_registration_status",
    description: "Confirms, waitlists or withdraws one sign-up. Withdrawing brings in the next person waiting. Needs the key.",
    inputSchema: object(
      {
        ...ref,
        registrationId: { type: "string", description: "The sign-up's id, from load_registrations." },
        status: { type: "string", enum: ["confirmed", "waitlisted", "withdrawn"] },
      },
      ["id", "key", "registrationId", "status"],
    ),
    annotations: { ...writes, idempotentHint: true },
    run: (db, args) => setRegistrationStatus(db, args as Parameters<typeof setRegistrationStatus>[1]),
  },
  {
    name: "cancel_event",
    description:
      "Calls an event off, lives or team. Its public pages say it was cancelled, with the reason, and sign-ups are refused. Everything is kept, so reopen_event puts it back. Needs the key.",
    inputSchema: object({ ...ref, reason }, ["id", "key"]),
    annotations: writes,
    run: (db, args) => cancelEvent(db, args as Parameters<typeof cancelEvent>[1]),
  },
  {
    name: "reopen_event",
    description: "Takes a cancellation back. The event is as it was before. Needs the key.",
    inputSchema: object(ref, ["id", "key"]),
    annotations: writes,
    run: (db, args) => reopenEvent(db, args as EventRef),
  },
  {
    name: "end_event_early",
    description:
      "Stops a running lives tournament now. Unfinished matches are not played; everyone still alive shares first place and the prize is split evenly between them, which changes who gets paid. It can't be taken back from here: only Undo on the director's phone reverses it. Confirm with the director first. Needs the key.",
    inputSchema: object({ ...ref, reason }, ["id", "key"]),
    annotations: { ...writes, destructiveHint: true },
    run: (db, args) => endEarly(db, args as Parameters<typeof endEarly>[1]),
  },
  {
    name: "delete_event",
    description:
      "Deletes an event for good: its public pages, the director's copy, every sign-up with its phone and email, and its saved rows. There is no undo; cancel_event is the step that can be taken back. Confirm with the director by the event's name first. Needs the key.",
    inputSchema: object(ref, ["id", "key"]),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    run: (db, args) => deleteEvent(db, args as EventRef),
  },
];
