# Privacy impact assessment: keeping personal information outside Quebec

> **DRAFT for lawyer review.** Written by the agent team on 2026-12-26. Nobody with legal training has checked it, and it reaches **no conclusion** on whether the protection is adequate: that is the lawyer's and Sunny's call. Where this draft says a fact was "checked", it was read from the repository or a provider's settings on 2026-12-26; everything else is marked **not checked**.

## Why this exists

Before a business communicates personal information outside Quebec, or has someone outside Quebec collect, use, communicate or keep it on its behalf, it must do a privacy impact assessment, and may go ahead only if the assessment shows the information would get adequate protection, in particular in light of generally recognized principles of personal information protection. The transfer must also be under a written agreement that reflects the assessment and any agreed measures (Act respecting the protection of personal information in the private sector, CQLR c P-39.1, s. 17, as changed by Law 25; in force 22 September 2023).

Runout's database, sign-in, server, error reports and phone notifications are run by providers whose hosting is, as far as we can tell, outside Quebec. This draft follows the CAI's own guide for these assessments.

## Sources

- CQLR c P-39.1, ss. 3.1, 3.3, 17: https://www.legisquebec.gouv.qc.ca/en/document/cs/p-39.1 (PDF: https://www.legisquebec.gouv.qc.ca/en/pdf/cs/P-39.1.pdf)
- CAI, *Réaliser une évaluation des facteurs relatifs à la vie privée: guide d'accompagnement à la démarche et à sa documentation*, version 3.1, April 2024 (s. 7.1 covers communication outside Quebec): https://www.cai.gouv.qc.ca/uploads/pdfs/CAI_GU_EFVP.pdf
- Supabase, available regions: https://supabase.com/docs/guides/platform/regions
- Vercel, global network and regions: https://vercel.com/docs/regions ; Montréal region (yul1), 20 January 2026: https://vercel.com/changelog/introducing-the-montreal-canada-vercel-region-yul1
- Runout's own privacy notice draft (what is collected and why): [privacy-notice-draft.md](privacy-notice-draft.md); retention: [retention.md](retention.md)

## 1. The project

Runout runs pool tournaments, leagues and venue tools: a web app (apps/events, Next.js on Vercel), a phone app (apps/mobile, Expo), and one server (routes under `/api/v1`, running on Vercel) that reads and writes a Supabase Postgres database and uses Supabase Auth for sign-in. It is run from Ontario. Players, directors and halls may live or play in Quebec; how many is unknown today.

**Scope of this assessment:** every place personal information is kept or processed outside the person's own device. Data kept only on a person's own phone or browser (their director keys, their sign-up's private code) isn't a communication to a third party and is out of scope.

**Who is involved**

| Role | Who |
| --- | --- |
| Person in charge of the protection of personal information (s. 3.1) | Sunny by default, as the business's highest authority (to be confirmed and published) |
| Prepared by | Runout agent team (draft only) |
| Reviews | A lawyer (not yet named) |
| Approves | Sunny |

## 2. What personal information is involved

Full list: the table in [privacy-notice-draft.md](privacy-notice-draft.md), "What we collect, and why". Grouped by sensitivity for this assessment:

| Group | What | Sensitivity (our reading) |
| --- | --- | --- |
| Contact details | Phone numbers and emails of players signing up, team captains, league captains and players; account sign-in emails | Medium: enough for unwanted contact, phishing and harassment |
| Sign-in | Email and password hash (Supabase Auth), sessions, device keys stored as hashes only | High if exposed: account takeover |
| Identity and play | Display names, team rosters, results, rated matches, Fargo IDs and ratings, drills and practice notes | Low to medium: results are public by design; practice notes are private |
| Account records | Consent history, links to past sign-ups, owned events and devices, audit log (ids only) | Low to medium |
| Memberships | Plan, status, price and dates; Stripe test-mode ids (card details stay with Stripe) | Medium (money) |
| Phone notifications | A push token per sign-up, only when the person allows it; saving is off by default until its retention is decided | Low to medium |
| Network | A one-way hash of the network address, counted per minute, for request limits | Low |
| Error reports | Errors from the web app, with page fragments, headers, bodies, query strings, cookies and user details removed before sending | Low (checked in code: `apps/events/sentry.shared.ts`) |

Not collected (per the privacy notice draft): birth dates, home addresses, card numbers, location. Two notes against that: the web upcoming-events page's "Near me" sends a location rounded to about 1 km to Runout's server after a tap (decision D-U02); and no minimum age is set yet (privacy notice open question 3), so information about minors may be held.

## 3. Where it goes

| Provider | What it holds or sees | Region | How we know |
| --- | --- | --- | --- |
| Supabase (database and Auth), **staging** `runout_local` | Made-up demo and QA data, to our knowledge no real people | `us-east-2`, East US (Ohio) | **Checked**: Supabase project list, 2026-12-26 |
| Supabase (database and Auth), **live** `runout` | Every group above except error reports | **Not checked.** The live project isn't visible to the connector the agent team uses, and the team may not touch production | Sunny to read it in the Supabase dashboard (Project settings, General) |
| Vercel, **dev** project `runout-dev` | Every request to the server routes passes through its functions; request logs | Functions in `iad1` (Washington, D.C., USA) | **Checked**: Vercel project settings, 2026-12-26 (`functionDefaultRegions: ["iad1"]`). The repository sets no region (`apps/events/vercel.json` has none) |
| Vercel, **live** project `runout` | Same, for real users | **Not checked** (production is off limits to the team). If it was left on Vercel's default, it is likely the same as dev | Sunny to read it in Vercel (Project settings, Functions) |
| Vercel's edge network | Static pages, and every request's network address passes through it | Worldwide by design (Vercel docs) | Vercel docs |
| Sentry | Error reports from the web app (scrubbed, see section 2) | **Not checked**: set on the Sentry organization, which the team can't read; the DSN is an environment value we don't read | Sunny to read it in Sentry's organization settings |
| Expo push service | The push token and the message text, only when sending a notification | **Not checked**; Expo is a US company, and messages go on through Apple's and Google's push services | Expo's terms and privacy policy, to be read |
| Stripe | Test mode only today: test customers and subscriptions. When live: card details and what people type on Stripe Checkout | **Not checked** | Before going live |
| Supabase Auth's email sender | Sign-in, confirm and reset emails, so each recipient's address | **Not checked**; the default sender is not meant for real users and a custom sender is a step before launch (team notes) | Before launch |

**Not checked anywhere:** where each provider keeps backups, logs and support access, and whether a provider's staff outside its hosting region can reach the data. These sit in each provider's data processing agreement (DPA), which nobody has read for this draft.

**A Canadian option exists.** Supabase offers `ca-central-1`, Canada (Central) (Supabase regions page; the page doesn't name a city). Vercel offers Montréal (`yul1`) as a function region since 20 January 2026. Moving both would keep the database and server work in Canada, and possibly in Quebec; whether that removes the need for a section 17 assessment (given backups, logs, support access and the providers being US companies) is a lawyer question (Q2). Moving the live database is a production change: Sunny's, and it needs a planned migration.

## 4. The section 17 factors

For each provider outside Quebec, s. 17 and the CAI guide (s. 7.1) ask us to weigh four things.

### 4.1 Sensitivity of the information

Section 2 above. The most sensitive items are contact details of people who never made an account (sign-up players, captains' teammates), sign-in data, and membership payment records once live. Results are public by design.

### 4.2 Purposes

Hosting and running Runout's own features, as the privacy notice lists them. No provider is given personal information for its own purposes as far as the code shows: Sentry gets scrubbed errors only, Expo gets a token and a message only, and there is no analytics or advertising tool (checked: no analytics package or script in the apps' code, 2026-12-26).

### 4.3 Protection measures

**In Runout's own code (checked in the repository):**

- Most reads and writes of stored data go through Runout's own server (`/api/v1`): accounts, saves and loads of an event, player sign-ups, rankings, leagues, memberships and hall pages. The database refuses direct access to its tables by default (row-level security), and the server's own functions are locked to the server's login.
- **Not all of them, though.** Some calls go from the browser or the phone straight to the database with the public (publishable) key. They can only read public columns or call database functions that check a key or code themselves, but they don't pass through Runout's server, so its request limits, logs and checks don't apply to them (only what the database functions check themselves). Checked in the repository on 2026-12-26:
  - **Web, `apps/events/lib/store.ts`:** the public copy of an event (`tournaments.state` and `rev`) and live updates on it over Supabase Realtime; `event_deleted`; `delete_event` (director key in the body). Only when the server's routes are switched off: `save_tournament`, `load_event` and `load_private`.
  - **Web, `apps/events/lib/signup-api.ts`** (with `@runout/api`'s `team-signups.ts`): a player's own sign-up, `my_signup` and `cancel_signup` (private sign-up code); team sign-up, `team_signup_info`, `register_team` (captain's phone and email), `set_team_signup`, `load_team_requests` and `set_team_request_status` (director key); the event's public copy. Only when the server's routes are switched off: `signup_info`, `register_player`, `load_registrations`, `set_signup` and `set_registration_status`.
  - **Phone, `apps/mobile/lib/director/device.ts`:** `delete_event` (director key), through the app's Supabase client.
  - **Phone, `apps/mobile/lib/public-event.ts`:** the public copy of an event and `event_deleted`, plain REST.
  - **Phone, `apps/mobile/lib/my-signups-remote.ts`:** `my_signup` and `cancel_signup`, plain REST.
  - **Phone, `apps/mobile/lib/team-signup-server.ts`:** the same five team sign-up functions as the web, plain REST (director key, or the captain's phone and email, in the body).
  - **Both apps:** signing in, and the sign-in session, go straight to Supabase Auth.
  For this assessment the point is the same either way: all of it lands at the same database provider and region. It matters for the risk table (section 5): these paths have none of the server's limits or logs.
- Director links and private sign-up links carry their key after `#`, which browsers never send to a server; Sentry reports have fragments, cookies, headers, bodies, query strings and user details removed.
- Device keys, claim codes and captain codes are stored as hashes only.
- Push token saving is off by default.
- Request limits count a one-way hash of the network address, not the address.
- Retention runs delete old data on a schedule ([retention.md](retention.md)); the live database's scheduler still has to be switched on before launch (team notes).

**At the providers (not checked; to read in each DPA and security page):** encryption at rest and in transit, who at the provider can reach the data and from where, sub-processors, breach notice to Runout and how fast, deletion when the contract ends, and any certification (for example SOC 2).

**Contractual (not in place):** s. 17 asks for a written agreement with each provider that reflects this assessment. Today the only agreements are each provider's standard online terms, accepted when the accounts were made; nobody has checked whether those, or their standard DPAs, meet s. 17.

### 4.4 Legal framework where the information goes

The providers above are US companies, and the regions we could check are in the USA.

What the CAI guide asks (s. 7.1, pp. 49 to 50, re-read 2026-12-26): weigh the sensitivity of the information, the purpose of its use, the protection measures including contractual ones, and the legal regime that applies in the State where the information would go, in particular the personal information protection principles that apply there. The information may go only if the assessment shows it would get adequate protection, in particular in light of generally recognized principles of personal information protection. The guide lists eleven such principles, and says the list is neither exhaustive nor final:

1. Accountability (*Responsabilité*)
2. Identifying purposes (*Détermination des fins*)
3. Limiting collection (*Limitation de la collecte*)
4. Consent (*Consentement*)
5. Privacy by design and by default (*Protection dès la conception et par défaut*)
6. Limiting use, disclosure and retention (*Limitation de l'utilisation, de la communication et de la conservation*)
7. Accuracy (*Exactitude*)
8. Security (*Sécurité*)
9. Transparency (*Transparence*)
10. Rights of the persons concerned (*Droits des personnes concernées*)
11. Recourse (*Recours*)

(English names are our translation of the guide's French.) The guide also notes that the law defines neither "generally recognized principles" nor "adequate protection".

**Our own question, not the CAI's:** whether laws that let public authorities in the USA reach data held by US providers bear on adequacy. The guide's s. 7.1 doesn't mention this; we raise it for the lawyer (Q3).

This draft doesn't attempt the comparison itself: it is a legal analysis for the lawyer (Q3).

## 5. Risks and what would lower them

| Risk | Without changes | What would lower it | Owner |
| --- | --- | --- | --- |
| Data held under a foreign legal framework, with access by authorities there | Present for every US-hosted provider | Canadian regions (Supabase `ca-central-1`, Vercel `yul1`); DPAs with notice of access requests where allowed | Sunny and lawyer |
| Calls that reach the database straight from the browser or phone (section 4.3) skip the server's limits and logs | Present for the listed paths | Server routes for these paths (a player's own sign-up is slice 8 of the logic migration; team sign-up has no route yet, decision 0039); until then, the database functions' own key and code checks | Team |
| A provider's own breach exposes Runout's data | Present | DPAs with breach notice terms; the [incident register](incident-register.md) records provider incidents; least data sent (already done for Sentry and Expo) | Sunny |
| People aren't told their information leaves Quebec | Present: the privacy notice has a placeholder for regions | Fill the notice's providers and regions once checked (privacy notice open question 4) | Team drafts, lawyer approves |
| No written agreement as s. 17 asks | Present | Read and accept each provider's DPA, or sign one; record which | Sunny |
| Sign-in emails sent by a sender not meant for real users | Present until launch | Custom email sender before launch, included in this assessment | Sunny |
| Information about minors outside Quebec | Unknown (no minimum age set) | Decide the minimum age first (privacy notice open question 3) | Sunny and lawyer |

## 6. Steps before real users

1. Sunny reads the live Supabase, live Vercel and Sentry regions and fills section 3.
2. Sunny and the lawyer decide whether to move to Canadian regions first (section 3, last paragraph).
3. For each provider that stays outside Quebec: read its DPA and security page, fill section 4.3's provider row, and keep a copy of the accepted agreement.
4. The lawyer does the legal framework comparison (section 4.4) and says whether protection is adequate.
5. Sunny approves or refuses each transfer in writing here, with the date. If protection isn't adequate, the information must not go (CAI guide, s. 7.1).
6. Update the privacy notice's providers and regions to match.
7. Review this assessment whenever a provider, a region or what is collected changes.

## 7. What this draft couldn't check

- The live Supabase project's region (not visible to the team's connector; production is off limits).
- The live Vercel project's function region (production is off limits).
- Sentry's data region, Expo's and Stripe's processing locations, and Supabase Auth's email sender.
- Where any provider keeps backups and logs, and who can reach them from where.
- Every provider's DPA, security terms and sub-processor list.
- How many users are in Quebec.
- Whether the staging database holds anything about real people (the team believes it holds made-up data only).

## Open questions for the lawyer

1. Does s. 17 apply to Runout at all for a given person: Runout is run from Ontario. Does using a US host for a Quebec resident's information count as communicating it "outside Quebec" under s. 17, and does PIPEDA's own guidance on processing across borders add anything?
2. If the database and functions move to Canada (Supabase `ca-central-1`, Vercel Montréal), is a s. 17 assessment still needed for backups, logs, support access, Sentry, Expo and Stripe?
3. The legal framework comparison for the USA against the guide's eleven principles (section 4.4); whether access to data by US public authorities bears on adequacy (our question, not the guide's); and whether the providers' standard DPAs are enough as the written agreement s. 17 asks for.
4. Does this assessment also need to cover the s. 3.3 assessment for building the system itself, or is that a separate document?
5. Does the privacy notice need to name each country, or is "outside Quebec and Canada" enough?
