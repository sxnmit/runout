# Memberships: user journeys and acceptance checks

Team C (tests first), Dec 17, 2026. Area: venue membership plans, a player joining, cancelling and renewing,
member pricing on events, and a venue staff view of members. Stripe runs in TEST MODE ONLY: no live key is
accepted and no live-mode event is applied. Tests: packages/domain/tests/membership.test.ts,
packages/api/tests/memberships-routes.test.ts, packages/api/tests/memberships-postgres.test.ts (real Postgres 16).
They skip with a TODO until the code lands, then turn on by themselves.

## Journeys

Venue owner or manager
1. Make a plan: name, monthly or yearly price, and an event discount (0 to 100%). Currency is the venue's.
2. Edit a plan: name, price, discount. A price change applies to new joins only; current members keep their price.
   The interval can't change (make a new plan instead).
3. Archive (delete) a plan: it leaves the public list and can't be joined; current members keep it to the end of their period.
4. See members (staff can too): name, plan, status, when the period ends, when it will cancel. Filter by status.
   No email or phone in the list.
5. Cancel a member's membership (owner or manager): it ends at the end of the paid period.
6. Check a member at the counter (audit Dec 27, web and phone): Find a member narrows the loaded list by name
   (start of any name word, any case, accents ignored; it sends nothing and shows nothing the list didn't), and
   each row says Member or Not a member right now (member prices apply now). The member shows their pass; staff
   compare it with the row. Rules: @runout/domain/member-check.

Player
1. See a venue's plans (no sign-in needed), cheapest first.
2. Join: signed in, pick a plan, go to Stripe Checkout (test mode). The membership is pending until Stripe confirms payment.
   Joining again before paying replaces the pending one. One live membership per venue.
3. Paid: Stripe's webhook activates the membership for one interval. Each paid invoice renews it (never shortens it,
   the same event twice applies once).
4. Member price on events: an event's entry at that venue shows the member price (best live membership's discount).
   An event is "at a venue" once an owner or manager there who also holds the event's director key puts it there
   (Manage memberships, Events at this venue, paste the director link), or once the event's director asks from the
   event (Sign-ups tab, Hall card, web and phone) and the hall's owner or a manager accepts; a director who is the
   hall's owner or a manager is put there at once (decision 0050, migration 0243). The sign-up page (/join/:id) then shows a
   signed-in member "Member price at <venue>: $X (you save $Y)". Routes: GET /events/:eventId/price?entry=<cents>
   (public), PUT /events/:eventId/venue { venueId | null, directorKey? }, GET /venues/:venueId/events (staff).
   Table public.event_venues (0181), changed only through 0243's audited functions. Requests (0050):
   POST /events/:eventId/hall { directorKey } (the director's view), POST and DELETE /events/:eventId/hall-request
   { venueId, directorKey } / { directorKey } (signed in), GET /venues/:venueId/hall-requests and POST
   /venues/:venueId/hall-requests/:eventId/accept|refuse (owner or manager). Table public.event_hall_requests.
9. Delete my account: every membership Stripe still bills is cancelled now at Stripe (no refund of the paid period)
   and marked ended before the account is deleted. If Stripe can't be reached, nothing is deleted (503, try again).
5. Cancel: stays a member to the end of the paid period, then ends. Can resume before the period ends.
6. Payment fails: past_due; member pricing stays until the period ends while Stripe retries.
7. Remove a membership from my list: allowed when pending (never charged) or ended; a live one must be cancelled first.
8. Rejoin after it ended.
10. Member pass (web /memberships/pass/:id, phone Me > My memberships > Show member pass, while it runs): the hall,
    my name as the hall's member list shows it, Member or Not a member right now, the plan and the staff list's own
    status line, a clock ticking to the second and when Runout last answered (after 5 minutes it asks to check
    again and stops looking current). No id, code, email or phone. It reads only GET /me.

Stripe webhook
- Signed with Stripe's scheme (t=..., v1=HMAC-SHA256), 5 minute tolerance. Bad, old or missing signature: 400, nothing changes.
- Live-mode events: 400, nothing changes. No webhook secret configured: 503.
- Unknown event types and unknown subscriptions: 200, ignored and logged.

## Decisions
- ASSUMED (medium, Dec 17 follow-ups): putting an event at a venue needs both the director key and an owner or manager
  role there; taking it off needs either. The member price is shown only: the host still collects the entry, and the
  director's paid amounts are not changed.
- ASSUMED (medium, Dec 17 follow-ups): deleting an account cancels subscriptions immediately (not at period end), with
  no refund, since nobody could use or cancel a membership with no account.
- ASSUMED (medium): past_due keeps member pricing until the paid period ends (Stripe retries the card meanwhile).
- ASSUMED (small): the event discount follows the plan as it is now, not as it was when the member joined.
- ASSUMED (small): members are accounts (auth user ids); no player record link is needed for memberships.
- ASSUMED (small): the member list shows the account's display name, "Member" when there is none.

## Contract (names the code must use)
## 1. Domain: packages/domain/src/membership.ts (export "./membership" in package.json)
Pure. No storage, no clock reads.

Constants
- INTERVALS = ["month", "year"] as const. MAX_PLAN_NAME = 60. MAX_PRICE_CENTS = 100_000_00 (100,000 dollars).
- PLAN_REFUSALS: Record<"noName"|"nameTooLong"|"badPrice"|"badInterval"|"badDiscount", string>
- JOIN_REFUSALS: Record<"planInactive"|"alreadyMember"|"wrongVenue", string>
- CANCEL_REFUSALS: Record<"notActive"|"alreadyCancelling", string>
- RESUME_REFUSALS: Record<"notCancelling"|"periodOver", string>
- REMOVE_REFUSALS: Record<"cancelFirst", string>

Types
- Interval = "month" | "year"
- PlanInput = { name: string; priceCents: number; interval: Interval; eventDiscountPct: number }
- Plan = PlanInput & { id: string; venueId: string; currency: string; active: boolean }
- MembershipStatus = "pending" | "active" | "cancelling" | "past_due" | "cancelled"
- Membership = { id; planId; venueId; userId; status: MembershipStatus; priceCents: number (price when joined, kept on plan price edits);
  startedAt: number | null; periodEnd: number | null; cancelAt: number | null }

Functions
- planRefusal(input: unknown-ish PlanInput): keyof PLAN_REFUSALS | null
  name trimmed 1..MAX_PLAN_NAME; priceCents integer 0..MAX_PRICE_CENTS (0 allowed: a free plan); interval in INTERVALS;
  eventDiscountPct integer 0..100.
- addInterval(at: number, interval): number. Calendar months in UTC, day clamped to the month's end
  (Jan 31 + month = Feb 28, or 29 in a leap year; Feb 29 2028 + year = Feb 28 2029).
- isMember(m: Membership, now): boolean. True when status is active, cancelling or past_due AND periodEnd > now.
  pending and cancelled are never members. (ASSUMED medium: past_due keeps member pricing until periodEnd, as Stripe retries.)
- joinRefusal(plan: Plan, venueId: string, mine: Membership[] (this user's, any venue), now): key | null
  planInactive if !plan.active; wrongVenue if plan.venueId !== venueId; alreadyMember if any of mine at this venue
  isMember(now) or is pending (one membership per venue at a time).
- activate(m, plan, paidAt): Membership -> status active, startedAt = startedAt ?? paidAt, periodEnd = addInterval(paidAt, plan.interval), cancelAt null.
- renew(m, plan, periodEnd: number): Membership -> periodEnd = max(m.periodEnd ?? 0, periodEnd); status stays cancelling if
  cancelling, otherwise active. Idempotent: renewing twice with the same periodEnd changes nothing.
- cancelRefusal(m, now): key | null. notActive unless isMember(now) (and not cancelling); alreadyCancelling if cancelling.
- cancel(m, now): status cancelling, cancelAt = periodEnd. Throws on a refusal. Input not mutated.
- resumeRefusal(m, now): notCancelling if status !== "cancelling"; periodOver if periodEnd <= now.
- resume(m, now): status active, cancelAt null. Throws on a refusal.
- end(m): status cancelled (subscription gone at Stripe). periodEnd kept for history.
- removeRefusal(m, now): "cancelFirst" when isMember(now); null otherwise (pending, cancelled, or period over may be removed).
- memberPriceCents(entryCents, discountPct): Math.round(entryCents * (100 - pct) / 100); never below 0, never above entryCents.
- priceFor(entryCents, venueId, plans: Plan[], mine: Membership[], now): { cents; member: boolean; planId: string | null }
  The lowest price among this user's memberships at that venue that are isMember(now), using each membership's plan's
  current eventDiscountPct. No membership -> { cents: entryCents, member: false, planId: null }.

## 2. API: handleMemberships(request, deps) exported from packages/api/src/server/index.ts
Also export verifyStripeSignature and billingFromEnv from there.

deps: { store: MembershipsStore|null; billing: Billing|null; webhookSecret: string|null; limits: LimitsConfig|null;
        auth: StaffAuthConfig|null; now?; log?; report?; requestId? }
Billing (the port to Stripe, test mode; the real one calls Stripe's REST API with fetch, no new npm package):
  createCheckout(i: { membershipId; planId; venueId; userId; priceCents; currency; interval; planName }): Promise<{ url: string; sessionId: string }>
  cancelAtPeriodEnd(subscriptionId: string): Promise<void>
  resume(subscriptionId: string): Promise<void>
  cancelNow(subscriptionId: string): Promise<void>
billingFromEnv(env): Billing | null. Null when STRIPE_SECRET_KEY is missing OR does not start with "sk_test_" or "rk_test_"
  (a live key is never used; log or report it, never print the key).
verifyStripeSignature(payload: string, header: string, secret: string, nowMs: number, toleranceSec = 300): boolean
  Stripe's scheme: header "t=<unix seconds>,v1=<hex hmac-sha256 of `${t}.${payload}` with secret>" (several v1 allowed).
  False on a bad hmac, a missing part, or |now - t| > tolerance. Constant-time compare.

Test store: membershipsTestStore(seed: MembershipsSeed): Promise<MembershipsStore> exported from packages/api/src/testing.ts
(PGlite over the real migrations, so RLS and SQL run).
MembershipsSeed = { users: { id; name }[]; venues: { id; name; currency?: string; staff: { userId; role: "owner"|"manager"|"staff" }[] }[] }
Real store: membershipsStore(target: string | Options) exported from @runout/db/server (pooled postgresConnection,
parameters sent as text, so every SQL parameter needs its cast, and lists/objects go as JSON text with ::jsonb).

Replies: { data } on success, { error: { code, message, fields } } on failure (same envelope as the other routes).
Error codes used by the tests: 400 "invalid" (with refusal key in error.fields[0].path or error.message, tests only check status+code),
401 "unauthorized", 403 "forbidden", 404 "not_found", 409 "conflict", 503 "unavailable".
Who: owner and manager edit plans and cancel members; owner, manager and staff read the member list.

Routes, all under /api/v1/memberships
Public
- GET  /venues/:venueId/plans -> 200 { plans: Plan[] } active plans only, cheapest first. Unknown venue 404. No token needed.
- GET  /venues/:venueId/price?entry=<cents> -> 200 { cents, member, planId }. No token: full price. Bad entry 400.
Staff (Bearer token, venue role)
- POST   /venues/:venueId/plans {name, priceCents, interval, eventDiscountPct} -> 201 { plan }. Currency is the venue's.
- PATCH  /venues/:venueId/plans/:planId (any of name, priceCents, eventDiscountPct; interval can't change: 400) -> 200 { plan }.
  A price edit applies to new joins only: existing memberships keep their priceCents.
- DELETE /venues/:venueId/plans/:planId -> 200 { plan } with active false (archived; live members keep their membership to period end).
  A plan from another venue -> 404.
- GET    /venues/:venueId/members[?status=<MembershipStatus>] -> 200 { members: { membershipId; userId; name; planId; planName; status; periodEnd; cancelAt }[] }
  This venue's only, newest first. No user's email or phone in it.
- POST   /venues/:venueId/members/:membershipId/cancel -> 200 { membership } status cancelling (billing.cancelAtPeriodEnd called).
Player (Bearer token)
- POST   /venues/:venueId/plans/:planId/join -> 201 { membership (status pending), checkoutUrl }. billing null -> 503 and no membership made.
  Refusals -> 409. A pending one for the same plan is replaced, not duplicated (ASSUMED small).
- GET    /me -> 200 { memberships: (Membership & { planName; venueName })[]; holder: string | null } the caller's only;
  holder is the caller's own display name, read as the staff member list reads it (null with no account).
- POST   /me/:membershipId/cancel -> 200 { membership } cancelling, cancelAt = periodEnd; billing.cancelAtPeriodEnd(subscriptionId). Someone else's -> 404.
- POST   /me/:membershipId/resume -> 200 { membership } active; billing.resume(subscriptionId).
- DELETE /me/:membershipId -> 200 when removable (pending: no charge ever made, or cancelled); live -> 409 cancelFirst.
Stripe webhook
- POST /stripe/webhook, header Stripe-Signature. deps.webhookSecret null -> 503. Bad or old signature -> 400, nothing changes.
  livemode true -> 400, nothing changes. Unknown event types -> 200 ignored. The same event id twice -> 200, applied once.
  checkout.session.completed: data.object { id, mode: "subscription", subscription, customer, metadata: { membershipId } }
    -> membership activate(paidAt = event.created * 1000), keeps the subscription id.
  invoice.paid: data.object { id, subscription, lines: { data: [{ period: { start, end } }] } } -> renew(periodEnd = end * 1000).
  invoice.payment_failed: data.object { subscription } -> status past_due.
  customer.subscription.deleted: data.object { id } -> end().
  A subscription id we don't know -> 200 ignored (log it).
