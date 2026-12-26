// The database side of the memberships routes (0180_memberships.sql): plain
// SQL, no rules. The rules are in packages/domain/src/membership.ts; the use
// cases in packages/api/src/server/memberships.ts. Written over the same small
// Connection as store.ts, so it runs on the pooled Postgres connection in
// production (every parameter sent as text, so every one is cast here, and
// lists go as JSON) and on PGlite in tests.

import type { Membership, MembershipStatus, Plan } from "@runout/domain/membership";
import { StoreUnavailable, storeOver, unavailableCode, type Connection, type LimitCheck, type LimitState, type Sql } from "./store.ts";

/** A membership with the Stripe ids the webhook matches on. */
export type MembershipRow = Membership & { subscriptionId: string | null; checkoutId: string | null; createdAt: number };

export type MemberListRow = MembershipRow & { name: string | null; planName: string };

export type VenueEventRow = { eventId: string; name: string; date: string; setAt: number };

export type HallLinkStatus = "linked" | "forbidden" | "no-event";
export type HallUnlinkStatus = "unlinked" | "none" | "forbidden";
export type HallAskStatus = "linked" | "waiting" | "already" | "refused-recently" | "busy" | "no-event" | "no-venue";
export type HallAnswerStatus = "accepted" | "refused" | "forbidden" | "gone";
/** A request waiting at a hall, as its owner and managers see it: nothing about who asked. */
export type HallRequestRow = { eventId: string; name: string; date: string; askedAt: number };
/** expired: a waiting request nobody answered in 14 days (0243). */
export type HallRequestStatus = "waiting" | "accepted" | "refused" | "expired";
export type HallState = {
  venue: { venueId: string; venueName: string } | null;
  request: { venueId: string; venueName: string; status: HallRequestStatus; askedAt: number; answeredAt: number | null } | null;
};

export type HistoryAction = "joined" | "activated" | "renewed" | "past_due" | "cancel_requested" | "resumed" | "ended";

export type PlanChange = Partial<{ name: string; priceCents: number; eventDiscountPct: number; active: boolean }>;

/** Everything the memberships use cases read and write, inside one transaction. */
export interface MembershipsTx {
  /** The venue's name and currency, or null when there is no such venue. */
  venue(venueId: string): Promise<{ name: string; currency: string } | null>;
  /** The user's role at the venue (owner, manager, staff), or null. */
  venueRole(venueId: string, userId: string): Promise<string | null>;
  /** Display names of these accounts; an id with no account is left out. */
  names(userIds: string[]): Promise<Map<string, string>>;
  /** Takes turns with any other change to this user's memberships at this venue, to the end of the transaction. */
  lockMember(venueId: string, userId: string): Promise<void>;
  /** The venue's plans, cheapest first; only open ones with `activeOnly`. */
  plans(venueId: string, activeOnly: boolean): Promise<Plan[]>;
  /** Plans by id, any venue. */
  plansById(ids: string[]): Promise<Plan[]>;
  plan(id: string, lock?: boolean): Promise<Plan | null>;
  addPlan(plan: Omit<Plan, "id" | "active">, by: string, at: number): Promise<Plan>;
  updatePlan(id: string, change: PlanChange, at: number): Promise<Plan>;
  /** Every membership of this user, newest first. */
  membershipsOf(userId: string): Promise<MembershipRow[]>;
  membership(id: string, lock?: boolean): Promise<MembershipRow | null>;
  bySubscription(subscriptionId: string, lock?: boolean): Promise<MembershipRow | null>;
  /** The venue's memberships with each member's name, newest first, optionally of one status. */
  members(venueId: string, status: MembershipStatus | null): Promise<MemberListRow[]>;
  addMembership(m: Omit<MembershipRow, "id" | "createdAt">, at: number): Promise<MembershipRow>;
  /** Writes status, times and Stripe ids; never the plan, venue, user or price. */
  putMembership(m: MembershipRow, at: number): Promise<void>;
  deleteMembership(id: string): Promise<boolean>;
  addHistory(membershipId: string, action: HistoryAction, by: string | null, status: MembershipStatus, at: number): Promise<void>;
  /** Records a Stripe event id; false when it was already recorded (apply it once). */
  markEvent(id: string, type: string): Promise<boolean>;
  /** A Runout event's director key hash (null when it has no key row) and its name, or null when there is no such event. */
  event(eventId: string): Promise<{ keyHash: string | null; name: string } | null>;
  /** The stored key hash a device key's hash stands for at this event (0232), or null. Optional so stand-in stores need not carry it. */
  deviceKeyHash?(hash: string, eventId: string): Promise<string | null>;
  /** The venue an event is at (event_venues), or null. */
  eventVenue(eventId: string): Promise<string | null>;
  /**
   * A venue's owner or manager (`by`) puts an event at the venue, replacing any earlier venue
   * (0243 server_event_hall_link, audited). "forbidden" when `by` is not its owner or manager.
   */
  linkEvent(eventId: string, venueId: string, by: string, at: number): Promise<HallLinkStatus>;
  /**
   * Takes an event off its venue (0243, audited): `by` director (the server checked the key;
   * actor is the signed-in account or null) or hall (actor must be an owner or manager there).
   */
  unlinkEvent(eventId: string, actor: string | null, by: "director" | "hall"): Promise<HallUnlinkStatus>;
  /** The director (signed in as `actor`) asks to put the event at the venue (0243). */
  hallAsk(eventId: string, venueId: string, actor: string, at: number): Promise<HallAskStatus>;
  /** The director takes a waiting request back (0243). */
  hallWithdraw(eventId: string, actor: string | null): Promise<"withdrawn" | "none">;
  /** The venue's owner or manager accepts or turns down a waiting request (0243). */
  hallAnswer(eventId: string, venueId: string, actor: string, accept: boolean, at: number): Promise<HallAnswerStatus>;
  /** The requests waiting at a venue at `at` (asked in the 14 days before), oldest first, or null when `actor` is not its owner or manager. */
  hallRequests(venueId: string, actor: string, at: number): Promise<HallRequestRow[] | null>;
  /** Where an event is and its last request at `at`, for its director. */
  hallState(eventId: string, at: number): Promise<HallState>;
  /** The events at a venue, newest link first, with each event's name and date from its public copy. */
  venueEvents(venueId: string): Promise<VenueEventRow[]>;
}

export interface MembershipsStore {
  /** The request limits, as on the other routes. */
  limit(check: LimitCheck): Promise<LimitState>;
  /** One transaction. */
  run<T>(fn: (tx: MembershipsTx) => Promise<T>): Promise<T>;
}

const LIMITS =
  "select set_config('statement_timeout', '3s', true), set_config('lock_timeout', '2s', true), set_config('idle_in_transaction_session_timeout', '10s', true)";

const ms = (v: number | string | null): number | null => (v === null ? null : Math.round(Number(v)));

const PLAN_COLUMNS = `p.id::text as id, p.venue_id::text as venue_id, p.name, p.price_cents, p.currency, p."interval" as plan_interval,
  p.event_discount_pct, p.active`;

type PlanSqlRow = {
  id: string;
  venue_id: string;
  name: string;
  price_cents: number;
  currency: string;
  plan_interval: Plan["interval"];
  event_discount_pct: number;
  active: boolean;
};

const planOf = (r: PlanSqlRow): Plan => ({
  id: r.id,
  venueId: r.venue_id,
  name: r.name,
  priceCents: Number(r.price_cents),
  currency: r.currency,
  interval: r.plan_interval,
  eventDiscountPct: Number(r.event_discount_pct),
  active: r.active,
});

const MEMBERSHIP_COLUMNS = `m.id::text as id, m.plan_id::text as plan_id, m.venue_id::text as venue_id, m.user_id::text as user_id,
  m.status, m.price_cents, extract(epoch from m.started_at) * 1000 as started_at, extract(epoch from m.period_end) * 1000 as period_end,
  extract(epoch from m.cancel_at) * 1000 as cancel_at, m.stripe_subscription_id, m.stripe_checkout_id,
  extract(epoch from m.created_at) * 1000 as created_at`;

type MembershipSqlRow = {
  id: string;
  plan_id: string;
  venue_id: string;
  user_id: string;
  status: MembershipStatus;
  price_cents: number;
  started_at: number | string | null;
  period_end: number | string | null;
  cancel_at: number | string | null;
  stripe_subscription_id: string | null;
  stripe_checkout_id: string | null;
  created_at: number | string;
};

const membershipOf = (r: MembershipSqlRow): MembershipRow => ({
  id: r.id,
  planId: r.plan_id,
  venueId: r.venue_id,
  userId: r.user_id,
  status: r.status,
  priceCents: Number(r.price_cents),
  startedAt: ms(r.started_at),
  periodEnd: ms(r.period_end),
  cancelAt: ms(r.cancel_at),
  subscriptionId: r.stripe_subscription_id,
  checkoutId: r.stripe_checkout_id,
  createdAt: ms(r.created_at) ?? 0,
});

/** A jsonb answer: an object on PGlite, maybe text through a pooled driver. */
const jsonOf = (v: unknown): unknown => (typeof v === "string" ? JSON.parse(v) : v);

/** The status of a 0243 function's {status} answer. */
async function status<T extends string>(sql: Sql, text: string, params: unknown[]): Promise<T> {
  const { rows } = await sql.query<{ r: unknown }>(text, params);
  const r = jsonOf(rows[0]?.r) as { status?: unknown } | null;
  if (!r || typeof r.status !== "string") throw new Error("0243 answered no status");
  return r.status as T;
}

/** A time in milliseconds as a timestamptz parameter. */
const AT = (n: number) => `to_timestamp($${n}::double precision / 1000)`;

function membershipsTx(sql: Sql): MembershipsTx {
  const one = async (text: string, params: unknown[]) => (await sql.query<MembershipSqlRow>(text, params)).rows[0] ?? null;
  const names = async (userIds: string[]): Promise<Map<string, string>> => {
    if (userIds.length === 0) return new Map();
    const { rows } = await sql.query<{ user_id: string; name: string }>(
      `select user_id::text as user_id, name from public.server_memberships_names($1::jsonb)`,
      [userIds],
    );
    return new Map(rows.map((r) => [r.user_id, r.name]));
  };
  return {
    async venue(venueId) {
      const { rows } = await sql.query<{ name: string; currency: string }>(`select name, currency from public.server_memberships_venue($1::uuid)`, [venueId]);
      return rows[0] ?? null;
    },
    async venueRole(venueId, userId) {
      const { rows } = await sql.query<{ role: string | null }>(`select public.server_venue_role($1::uuid, $2::uuid) as role`, [venueId, userId]);
      return rows[0]?.role ?? null;
    },
    names,
    async lockMember(venueId, userId) {
      await sql.query(`select pg_advisory_xact_lock(hashtextextended('membership:' || $1::text || ':' || $2::text, 0))`, [venueId, userId]);
    },
    async plans(venueId, activeOnly) {
      const { rows } = await sql.query<PlanSqlRow>(
        `select ${PLAN_COLUMNS} from public.membership_plans p
          where p.venue_id = $1::uuid and (p.active or not $2::boolean)
          order by p.price_cents, p.name, p.id`,
        [venueId, activeOnly],
      );
      return rows.map(planOf);
    },
    async plansById(ids) {
      if (ids.length === 0) return [];
      const { rows } = await sql.query<PlanSqlRow>(
        `select ${PLAN_COLUMNS} from public.membership_plans p where p.id in (select jsonb_array_elements_text($1::jsonb)::uuid)`,
        [ids],
      );
      return rows.map(planOf);
    },
    async plan(id, lock = false) {
      const { rows } = await sql.query<PlanSqlRow>(`select ${PLAN_COLUMNS} from public.membership_plans p where p.id = $1::uuid${lock ? " for update" : ""}`, [id]);
      return rows[0] ? planOf(rows[0]) : null;
    },
    async addPlan(plan, by, at) {
      const { rows } = await sql.query<PlanSqlRow>(
        `insert into public.membership_plans as p (venue_id, name, price_cents, currency, "interval", event_discount_pct, created_by, created_at, updated_at)
         values ($1::uuid, $2::text, $3::int, $4::text, $5::text, $6::int, $7::uuid, ${AT(8)}, ${AT(8)})
         returning ${PLAN_COLUMNS}`,
        [plan.venueId, plan.name, plan.priceCents, plan.currency, plan.interval, plan.eventDiscountPct, by, at],
      );
      return planOf(rows[0]);
    },
    async updatePlan(id, change, at) {
      const { rows } = await sql.query<PlanSqlRow>(
        `update public.membership_plans as p
            set name = coalesce($2::text, p.name),
                price_cents = coalesce($3::int, p.price_cents),
                event_discount_pct = coalesce($4::int, p.event_discount_pct),
                active = coalesce($5::boolean, p.active),
                updated_at = ${AT(6)}
          where p.id = $1::uuid
          returning ${PLAN_COLUMNS}`,
        [id, change.name ?? null, change.priceCents ?? null, change.eventDiscountPct ?? null, change.active ?? null, at],
      );
      return planOf(rows[0]);
    },
    async membershipsOf(userId) {
      const { rows } = await sql.query<MembershipSqlRow>(
        `select ${MEMBERSHIP_COLUMNS} from public.memberships m where m.user_id = $1::uuid order by m.created_at desc, m.id`,
        [userId],
      );
      return rows.map(membershipOf);
    },
    async membership(id, lock = false) {
      const r = await one(`select ${MEMBERSHIP_COLUMNS} from public.memberships m where m.id = $1::uuid${lock ? " for update" : ""}`, [id]);
      return r ? membershipOf(r) : null;
    },
    async bySubscription(subscriptionId, lock = false) {
      const r = await one(
        `select ${MEMBERSHIP_COLUMNS} from public.memberships m where m.stripe_subscription_id = $1::text${lock ? " for update" : ""}`,
        [subscriptionId],
      );
      return r ? membershipOf(r) : null;
    },
    async members(venueId, status) {
      const { rows } = await sql.query<MembershipSqlRow & { plan_name: string }>(
        `select ${MEMBERSHIP_COLUMNS}, p.name as plan_name from public.memberships m
           join public.membership_plans p on p.id = m.plan_id
          where m.venue_id = $1::uuid and ($2::text is null or m.status = $2::text)
          order by m.created_at desc, m.id`,
        [venueId, status],
      );
      const byUser = await names([...new Set(rows.map((r) => r.user_id))]);
      return rows.map((r) => ({ ...membershipOf(r), planName: r.plan_name, name: byUser.get(r.user_id) ?? null }));
    },
    async addMembership(m, at) {
      const r = await one(
        `insert into public.memberships as m (plan_id, venue_id, user_id, status, price_cents, started_at, period_end, cancel_at,
            stripe_checkout_id, stripe_subscription_id, created_at, updated_at)
         values ($1::uuid, $2::uuid, $3::uuid, $4::text, $5::int, ${AT(6)}, ${AT(7)}, ${AT(8)}, $9::text, $10::text, ${AT(11)}, ${AT(11)})
         returning ${MEMBERSHIP_COLUMNS}`,
        [m.planId, m.venueId, m.userId, m.status, m.priceCents, m.startedAt, m.periodEnd, m.cancelAt, m.checkoutId, m.subscriptionId, at],
      );
      return membershipOf(r as MembershipSqlRow);
    },
    async putMembership(m, at) {
      await sql.query(
        `update public.memberships
            set status = $2::text, started_at = ${AT(3)}, period_end = ${AT(4)}, cancel_at = ${AT(5)},
                stripe_checkout_id = $6::text, stripe_subscription_id = $7::text, updated_at = ${AT(8)}
          where id = $1::uuid`,
        [m.id, m.status, m.startedAt, m.periodEnd, m.cancelAt, m.checkoutId, m.subscriptionId, at],
      );
    },
    async deleteMembership(id) {
      const { count } = await sql.query(`delete from public.memberships where id = $1::uuid`, [id]);
      return count > 0;
    },
    async addHistory(membershipId, action, by, status, at) {
      await sql.query(
        `insert into public.membership_history (membership_id, action, by_user, status, at) values ($1::uuid, $2::text, $3::uuid, $4::text, ${AT(5)})`,
        [membershipId, action, by, status, at],
      );
    },
    async markEvent(id, type) {
      const { count } = await sql.query(`insert into public.stripe_events (id, type) values ($1::text, $2::text) on conflict (id) do nothing`, [id, type]);
      return count > 0;
    },
    async deviceKeyHash(hash, eventId) {
      const { rows } = await sql.query<{ r: string | null }>("select public.server_access_resolve($1::text, $2::text, null::uuid) as r", [hash, eventId]);
      return typeof rows[0]?.r === "string" ? rows[0].r : null;
    },
    async event(eventId) {
      const { rows } = await sql.query<{ key_hash: string | null; name: string | null }>(
        `select k.key_hash, t.state ->> 'name' as name from public.tournaments t
           left join public.tournament_keys k on k.id = t.id
          where t.id = $1::text`,
        [eventId],
      );
      const r = rows[0];
      return r ? { keyHash: r.key_hash ?? null, name: typeof r.name === "string" ? r.name : "" } : null;
    },
    async eventVenue(eventId) {
      const { rows } = await sql.query<{ venue_id: string }>(`select venue_id::text as venue_id from public.event_venues where event_id = $1::text`, [eventId]);
      return rows[0]?.venue_id ?? null;
    },
    async linkEvent(eventId, venueId, by, at) {
      return status<HallLinkStatus>(sql, `select public.server_event_hall_link($1::text, $2::uuid, $3::uuid, ${AT(4)}) as r`, [eventId, venueId, by, at]);
    },
    async unlinkEvent(eventId, actor, by) {
      return status<HallUnlinkStatus>(sql, `select public.server_event_hall_unlink($1::text, $2::uuid, $3::text) as r`, [eventId, actor, by]);
    },
    async hallAsk(eventId, venueId, actor, at) {
      return status<HallAskStatus>(sql, `select public.server_event_hall_ask($1::text, $2::uuid, $3::uuid, ${AT(4)}) as r`, [eventId, venueId, actor, at]);
    },
    async hallWithdraw(eventId, actor) {
      return status<"withdrawn" | "none">(sql, `select public.server_event_hall_withdraw($1::text, $2::uuid) as r`, [eventId, actor]);
    },
    async hallAnswer(eventId, venueId, actor, accept, at) {
      return status<HallAnswerStatus>(sql, `select public.server_event_hall_answer($1::text, $2::uuid, $3::uuid, $4::boolean, ${AT(5)}) as r`, [eventId, venueId, actor, accept, at]);
    },
    async hallRequests(venueId, actor, at) {
      const { rows } = await sql.query<{ r: unknown }>(`select public.server_event_hall_requests($1::uuid, $2::uuid, ${AT(3)}) as r`, [venueId, actor, at]);
      const list = jsonOf(rows[0]?.r);
      if (!Array.isArray(list)) return null;
      return list.map((x: Record<string, unknown>) => ({ eventId: String(x.eventId), name: String(x.name ?? ""), date: String(x.date ?? ""), askedAt: Number(x.askedAt) }));
    },
    async hallState(eventId, at) {
      const { rows } = await sql.query<{ r: unknown }>(`select public.server_event_hall_state($1::text, ${AT(2)}) as r`, [eventId, at]);
      const r = (jsonOf(rows[0]?.r) ?? {}) as { venue?: Record<string, unknown> | null; request?: Record<string, unknown> | null };
      const venue = r.venue ? { venueId: String(r.venue.venueId), venueName: String(r.venue.venueName ?? "") } : null;
      const q = r.request;
      const request = q
        ? {
            venueId: String(q.venueId),
            venueName: String(q.venueName ?? ""),
            status: q.status as HallRequestStatus,
            askedAt: Number(q.askedAt),
            answeredAt: q.answeredAt === null || q.answeredAt === undefined ? null : Number(q.answeredAt),
          }
        : null;
      return { venue, request };
    },
    async venueEvents(venueId) {
      const { rows } = await sql.query<{ event_id: string; name: string | null; date: string | null; set_at: number | string }>(
        `select e.event_id, t.state ->> 'name' as name, t.state ->> 'date' as date, extract(epoch from e.set_at) * 1000 as set_at
           from public.event_venues e join public.tournaments t on t.id = e.event_id
          where e.venue_id = $1::uuid
          order by e.set_at desc, e.event_id
          limit 200`,
        [venueId],
      );
      return rows.map((r) => ({ eventId: r.event_id, name: r.name ?? "", date: r.date ?? "", setAt: ms(r.set_at) ?? 0 }));
    },
  };
}

function rethrow(e: unknown): never {
  if (e instanceof StoreUnavailable) throw e;
  const code = unavailableCode(e);
  if (code !== null) throw new StoreUnavailable(code);
  throw e;
}

export function membershipsStoreOver(connection: Connection): MembershipsStore {
  const base = storeOver(connection);
  return {
    limit: (check) => base.limit(check),
    async run(fn) {
      try {
        return await connection.transaction(async (sql) => {
          await sql.query(LIMITS);
          return fn(membershipsTx(sql));
        });
      } catch (e) {
        rethrow(e);
      }
    },
  };
}
