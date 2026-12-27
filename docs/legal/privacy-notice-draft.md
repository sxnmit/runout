# Runout privacy notice: DRAFT for lawyer review

> **DRAFT. Not legal advice and not in force.** Written by the agent team on 2026-12-17 as a starting point for a lawyer. Every statement below must be checked against how Runout really runs before it is published. Version id in the app: `2026-12-17-draft` (`packages/domain/src/accounts.ts`, `CURRENT_VERSIONS`). When a lawyer's version replaces this one, the version id changes and every account is asked to agree again.

Baseline: Canada's PIPEDA (the 10 fair information principles). Notes for Quebec's Law 25 (Act respecting the protection of personal information in the private sector, as amended) are marked **[Law 25]**. Open questions for the lawyer are in the last section.

---

## Who we are

Runout runs pool tournaments, leagues and venue tools. [Legal name, address and contact to be filled in by Sunny.]

**Person in charge of personal information** (PIPEDA accountability; **[Law 25]** the "person in charge of the protection of personal information", by default the business's highest authority, title and contact published on the website): [Sunny to name; contact: a privacy email, which is Sunny's step after exams].

## What we collect, and why

We collect only what each feature needs (limiting collection).

| What | From whom | Why | Where it lives |
|---|---|---|---|
| Email and password (stored only as a hash) | People who make an account | Signing in, confirm and reset links | Supabase Auth |
| A new sign-in email you asked to change to, while it waits for its confirm link | Account holders changing their sign-in email | Sending the confirm link; swapping the address once it's opened | Supabase Auth, until the change is confirmed, cancelled or replaced. The device you asked on also keeps it for up to a day, to show the change as waiting |
| Display name | Account holders | Shown on your account and to directors you play for | Runout database |
| Consent history (which document version you agreed to, when; marketing yes or no) | Account holders | Proof of consent; asking again when a document changes | Runout database |
| Name, phone, optional email, optional Fargo ID and rating, skill | Players signing up for an event | The director runs the event, contacts players, seeds and handicaps | Runout database, visible to that event's director |
| Team name; captain's name, phone and optional email; each teammate's name and skill level | The captain asking for a spot for a team, from the event's sign-up page on the web or in the Runout phone app (the captain types the teammates' names and skill levels for them) | The director contacts the captain, checks the team fits the event's size and skill cap, and adds the team | Runout database, visible to that event's director. The public sign-up page shows only the names of teams waiting for the host |
| League team name and roster (display names, captain or player, when each joined or left) | Captains and players in a league; the operator when they bring last season's teams and players into the next season | Running the season: schedule, results, standings | Runout database. League, team names and standings are public; roster names go to the operator and team members |
| Name, phone and optional email of a league captain or player | Captains making a team, players joining one | The league operator contacts the team | Runout database, visible to the league operator only |
| League match results and every change to them (who entered or changed a result, and when) | Captains and the league operator | Standings, and checking a disputed result | Runout database. Scores and standings are public |
| Rated matches (players, venue, game type, winner, score, date), directors' corrections with their reason, your appeals with your reason and the director's answer, and whether you chose to be on public leaderboards | Directors who send results; players who appeal or choose | Working out ratings and leaderboards, and fixing mistakes | Runout database. Your name, rating and results are public only after you turn that on |
| Your own drills, practice sessions, notes and scores | Account holders who log practice | Showing your progress | Runout database, visible to you only (a drill you share by link shows that drill's text) |
| Your venue memberships: plan, status, price, dates, and the Stripe test-mode ids that tie them to a subscription | Account holders who join a venue's plan | Member prices, the venue's member list, matching Stripe's reports | Runout database. The venue's owners and managers see your display name, plan and status. Card details and what you type on Stripe's Checkout page are held by Stripe |
| Your phone's push token for one event sign-up (only if you allow notifications in the phone app; saving is off until its retention is decided) | Players using the phone app | Telling you when you're called to a table | Runout database, used only by the server to send through Expo |
| Links between your account and your past sign-ups, and nights you played as a walk-in that you claimed with a one-time code the event's director showed you in person (the code is stored only as a one-way hash, works for 15 minutes and is deleted within 20 minutes of being made) | Account holders who link or claim them | Your history in one place | Runout database |
| Which events, leagues and teams your account owns, and the phones and browsers you got them back on (whether each is a phone or a browser, when it was added and last used; device keys only as a one-way hash) | Account holders who link events or tap Get my events back | Getting your director, league operator or captain powers back on a new device; showing and removing your devices | Runout database, visible only to you |
| Event results and standings | Directors | Running the event; the public live view | Runout database (public by design) |
| Venue staff membership and roles | Venue owners | Who may work at a venue | Runout database |
| A one-way hash of your network address, counted per minute | Everyone using the server routes | Stopping abuse (request limits); the address itself is never stored | Runout database, deleted an hour after its window |
| An audit log of sensitive account actions (made, changed, exported, deleted, roles, consent, linking an event, getting events back, removing a device, a director making a claim code, claiming a walk-in's results, a director or admin removing a wrong link, an admin merging two player records of the same person), and of a director's corrections to a sign-up or a team request (which fields changed, never their values), with ids only | Account holders, admins | Security and accountability | Runout database, 2 years |
| When an admin merges two player records of the same person, the old record: its own name, phone and email, and a pointer to the record that was kept (everything else it held moves to the kept record) | Admins, after a preview | So a sign-up with that phone still finds you, old rankings links open the kept record, and a wrong merge can be undone exactly | Runout database, never shown. Kept while the kept record exists and deleted with it. Download my data lists the kept record, not the old one |
| Error reports (no page fragments, which is where sign-in links carry tokens) | Everyone | Fixing bugs | Sentry |

We do not collect birth dates, home addresses, payment card numbers (payments, when live, go to Stripe) or location.

**[Law 25]** No profiling, location or tracking technology is turned on by default. If any is added (analytics, cookies beyond what sign-in needs), it starts off and is turned on only with a separate yes.

## Consent

- Making an account needs a yes to the terms and to this notice, each recorded with its version and time. Nothing is pre-ticked.
- Marketing email is a separate, optional yes that starts off, and can be turned off at any time on the account page.
- Signing up for an event without an account: [the sign-up form's consent wording is an open question below].
- **[Law 25]** Consent must be clear, free, informed, given for specific purposes, requested separately for each purpose, and in simple terms. A minor under 14 needs a parent's consent: [open question below].

## How we use and share it

- With the director of an event you sign up for (your name, phone, email and rating for that event).
- With the director of a team event a captain asks to join: the captain's name, phone and email, and the names and skill levels of the teammates the captain listed. While the request waits, the team name is public on the sign-up page.
- Publicly: names and results on an event's live view and TV board; league, season and team names, match scores and standings on league pages; your name, rating and results on leaderboards only if you turn that on.
- With a league's operator: the phone and email of each captain and player on its teams.
- With a venue's owners and managers: your display name, plan and membership status if you join their plan, and appeals you make about a match at their venue.
- With service providers who host or process it for us: Supabase (database and sign-in), Vercel (hosting), Sentry (error reports), Stripe (payments, test mode only today), Expo (delivers phone notifications, given only the push token and the message). [Each provider's hosting region to be confirmed; see below.]
- Never sold. Never used for advertising.

**[Law 25]** Before personal information is communicated outside Quebec, a privacy impact assessment (PIA) is needed, and the information must get adequate protection there. Supabase, Vercel and Sentry may host outside Quebec and outside Canada.

## How long we keep it (retention)

Rules: `docs/legal/retention.md`, enforced in code.

- Account, consent history and links: until you delete your account, then removed at once.
- Sign-in (email, password hash, sessions): removed when you delete your account.
- A sign-in email change waiting for its confirm link: in Supabase Auth until you confirm, cancel or ask for another; on the device you asked on, up to a day. Asking for a change and cancelling one are in the audit log with ids only, never the address.
- Event sign-ups: kept with the event for its director's records. [Retention period after the event: open question.]
- Team sign-up requests (declined ones too, so the director can restore them): kept with the event and deleted with it. [Retention period after the event: proposed, waiting on Sunny; open question 1.]
- League teams, rosters and results: with the league. The operator can delete a season before it starts, or cancel a running season and then delete it, which removes its rosters, results and their history. A finished season can't be deleted, and a league with one is archived instead. A removed contact leaves the roster row with the typed name. [Retention period after a season ends: proposed, waiting on Sunny; open question 10.]
- League captain and player phone and email: [no rule removes them today; proposed, waiting on Sunny; open question 10.]
- Rated matches, corrections and appeals: [no retention rule today; they go when the venue is deleted, and a director sending an event's results again deletes that event's matches no longer in its results unless corrected or appealed; proposed, waiting on Sunny; open question 11.] Turning public leaderboards off hides you at once.
- Practice: until you delete it or your account.
- Memberships: while they run; deleting your account cancels any subscription first. [Retention period after a membership ends: proposed, waiting on Sunny; open question 12.]
- Phone push tokens: until the sign-up is withdrawn, the event ends, or [at most 30 days: proposed, waiting on Sunny; open question 13].
- What your account owns and your devices: until you delete your account, or the event, league or team is deleted. Removing a device deletes it and its keys at once.
- Audit log: 2 years, then purged automatically. Ids only.
- Request-limit counters: about an hour.
- Data exports: built when you ask, never stored.

## Your rights

On the account page you can, yourself and at any time:

- **See and download** everything Runout keeps about your account (JSON export: account, consents, linked sign-ups with their details, memberships and their history, your league team rows, your rated matches and rating history, your rating appeals and the answers to them, your leaderboard choice, your drills and practice sessions, your devices (each phone or browser, when it was added and last used, and which owned things it holds a key for) and what you own (kind, name, when linked), never a device key or any hash, and audit entries about you; other players' contact details and directors' private notes are never in it; an opponent is named only if they chose to be on public leaderboards). The account page shows the same devices and owned things, and lets you remove a device. **[Law 25]** portability in a structured, commonly used technological format.
- **Correct** your display name. To correct a sign-up's details, or a team request's (yours as captain, or your name on a team), ask the event's director: they can change a sign-up's name, phone and email, and a request's team name, captain's name, phone and email and players' names, from the Sign-ups tab on the web or the phone app. A team already added to the event is corrected on its Teams tab.
- **Withdraw** marketing consent.
- **See, download and delete** your practice data, and turn public leaderboards on or off.
- **Remove** a venue membership that has ended. To leave a league team, use your leave code or ask the captain or operator.
- **Delete** your account. Your sign-ups stay with their events, unlinked, so directors keep results. Team requests are never linked to an account, so they are not in your export and stay with their events too. [Whether deletion must also blank past sign-ups' names and phones: open question.]

You can also write to the person in charge of personal information. We answer within 30 days. You may complain to the Office of the Privacy Commissioner of Canada, and **[Law 25]** in Quebec to the Commission d'accès à l'information (CAI).

## Safeguards

- Access to stored data goes through our own server; the database refuses everything else by default (row-level security). A signed-in person can read only their own account rows.
- Passwords are hashed by Supabase Auth. Sign-in links work once and expire.
- Sensitive actions are written to an audit log in the same step.
- Least-privilege database login for the server; secrets never in the code.

**[Law 25]** Confidentiality incidents: keep a register of every incident; notify the CAI and the people affected promptly when there is a risk of serious injury. Register and response steps: [incident-register.md](incident-register.md).

---

## Open questions for the lawyer

1. Whether account deletion must also blank the name, phone and email on that person's past event sign-ups (today they stay with the event, unlinked), and how long a director may keep sign-up and team request details after an event (proposed, waiting on Sunny; review suggested 90 days after the event date).
2. Sign-ups without an account: what consent wording the public sign-up form needs (it collects name and phone today, with no consent box).
3. Minors: whether to set a minimum age for accounts (13, 14 or 16) or collect parental consent under 14 for Quebec.
4. Provider regions and transfers: which regions Supabase, Vercel and Sentry use, whether a PIA is needed before go-live, and the wording for transfers outside Quebec and Canada. Draft assessment: [pia-draft.md](pia-draft.md) (staging database in us-east-2, Ohio; dev functions in iad1, Washington; live regions not checked).
5. Public results: whether names on public live views need their own consent or notice at sign-up.
6. Who Runout's legal entity and person in charge of personal information are, and the privacy contact address.
7. Whether 2 years is right for the audit log, and 1 hour for request counters.
8. Terms of use: a separate draft is needed (the app's `/terms` page is a placeholder).
9. Team sign-ups: a captain gives other people's names and skill levels without asking them, and those people get no notice. Whether the captain must confirm they have their teammates' consent, what the form should say, and how a teammate can ask to be removed.
10. Leagues: how long rosters of former players and result history are kept after a season ends, and when a league captain's or player's phone and email are removed (no rule removes them today; suggested 90 days after their last season ends). Proposed, waiting on Sunny.
11. Rankings: how long rated matches and the reasons in corrections and appeals are kept (suggested 5 years for matches, 2 years after the decision for reasons), and whether account deletion should remove a player's rated matches or only unlink them. Proposed, waiting on Sunny.
12. Memberships: how long an ended membership and its history are kept (suggested 12 months after it ends), and whether account deletion should also delete the customer Stripe made at Checkout. Proposed, waiting on Sunny.
13. Phone push tokens: whether 30 days is the right limit (F-3, decision 0035). Proposed, waiting on Sunny.
