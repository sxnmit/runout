# Confidentiality incident register and response runbook

> **DRAFT for lawyer review.** Written by the agent team on 2026-12-26 from the official texts linked below. Nobody with legal training has checked it. Don't rely on it as legal advice, and don't treat a "no" from the checklist as final until a lawyer has read this.

Runout must keep a register of every confidentiality incident (Quebec's private sector privacy act, as changed by Law 25, s. 3.8) and a record of every breach of security safeguards (federal PIPEDA, s. 10.3). This file is both: what an entry holds, who fills it, when the Commission d'accès à l'information (CAI), the Privacy Commissioner of Canada (OPC) and the people affected must be told, and the steps to follow when something goes wrong.

Which law applies to which person (Quebec residents, Ontario, elsewhere) is open question 1 for the lawyer, below. Until it is answered, follow both: the stricter rule wins at each step.

## Sources

- Act respecting the protection of personal information in the private sector, CQLR c P-39.1 (Law 25 version), ss. 3.1, 3.5 to 3.8, 18.3: https://www.legisquebec.gouv.qc.ca/en/document/cs/p-39.1 (PDF: https://www.legisquebec.gouv.qc.ca/en/pdf/cs/P-39.1.pdf)
- Regulation respecting confidentiality incidents, CQLR c A-2.1, r. 3.1, ss. 3 to 8 (in force 22 September 2022): https://www.legisquebec.gouv.qc.ca/en/document/cr/A-2.1,%20r.%203.1 (Gazette officielle text: https://www.publicationsduquebec.gouv.qc.ca/fileadmin/gazette/pdf_encrypte/lois_reglements/2022A/105822.pdf)
- CAI, *Prévenir les incidents de confidentialité: guide explicatif pour les entreprises* (January 2026): https://www.cai.gouv.qc.ca/uploads/pdfs/CAI_GU_ENTR_Prevention_incidents.pdf
- PIPEDA, S.C. 2000, c. 5, s. 10.1 (report, notify, "real risk of significant harm"): https://laws-lois.justice.gc.ca/eng/acts/p-8.6/section-10.1.html
- Breach of Security Safeguards Regulations, SOR/2018-64, ss. 2 to 6: https://laws-lois.justice.gc.ca/eng/regulations/SOR-2018-64/FullText.html
- OPC, *What you need to know about mandatory reporting of breaches of security safeguards*: https://www.priv.gc.ca/en/privacy-topics/privacy-breaches/respond-to-a-privacy-breach-at-your-business/gd_pb_201810/

## What counts as an incident

**Quebec (s. 3.6).** A confidentiality incident is any of:

1. access to personal information not authorized by law;
2. use of personal information not authorized by law;
3. communication of personal information not authorized by law;
4. loss of personal information, or any other breach of its protection.

**Federal (PIPEDA s. 2(1)).** A breach of security safeguards is the loss of, unauthorized access to, or disclosure of personal information resulting from a breach of an organization's security safeguards, or from a failure to set them up.

**Every one goes in the register,** serious or not. The CAI guide says to record "tous les incidents de confidentialité", whether the risk of injury is serious or not; the OPC says the same for breaches that don't reach its threshold.

Runout examples that count (not a full list):

- a player's phone number or email shown to someone who isn't that event's director (a screen bug, a wrong export, a leaked director link);
- a director link (`#k=`) or private sign-up link (`#c=`) reaching someone it wasn't given to, or reaching Sentry or a log;
- a database or Vercel environment key, Supabase service key or Stripe key exposed (committed, pasted, printed);
- a backup, export file or seed file with real people's details left somewhere others can read;
- a row-level security rule or a server route that lets one account read another's data, even if nobody is known to have used it;
- a lost or stolen laptop or phone that is signed in as an admin or director with real data;
- personal information sent to the wrong email address or in the wrong league or hall;
- a provider (Supabase, Vercel, Sentry, Stripe, Expo) telling us they had an incident touching our data.

Not an incident: a refused sign-in attempt, a blocked request, a bug that showed only the person's own data back to them.

## Who does what

| Role | Who | What |
| --- | --- | --- |
| Person in charge of the protection of personal information (s. 3.1) | Sunny (the person with the highest authority in the business, by default, unless he delegates it in writing) | Owns this register. Is consulted on every risk assessment (s. 3.7). Decides on notices and sends them. His title and contact details must be published (s. 3.1); that is a step before launch. |
| Whoever finds it | Anyone: Sunny, an agent, a director, a player's report | Says so at once (see "Step 1"). Never waits to be sure. |
| Agent team | The lead and the agent who found or fixed it | Contains what they safely can in non-production, drafts the register entry and the facts for the risk assessment, never sends any notice, never contacts anyone, never touches production. |
| Lawyer | Not yet named | Reviews the risk decision for anything that might be serious, and every notice before it goes. |

## When to tell the CAI, the OPC and the people affected

| | Quebec (Law 25) | Federal (PIPEDA) |
| --- | --- | --- |
| Threshold | A **risk of serious injury** ("risque de préjudice sérieux") to the people concerned (s. 3.5). | A **real risk of significant harm** to an individual (s. 10.1(1)). |
| How to judge it | Weigh the sensitivity of the information, the anticipated consequences of its use, and the likelihood it will be used for injurious purposes; consult the person in charge (s. 3.7). | Weigh the sensitivity of the information and the probability it has been, is being or will be misused (s. 10.1(8)). Significant harm includes bodily harm, humiliation, damage to reputation or relationships, loss of employment or business opportunities, financial loss, identity theft, negative effects on the credit record and damage to or loss of property (s. 10.1(7)). |
| Who to tell | The CAI and each person whose information is concerned (s. 3.5). The business **may** also tell any person or body that could reduce the risk, giving them only the personal information needed for that, without the person's consent; the person in charge of the protection of personal information must then record that communication (s. 3.5). | The OPC (s. 10.1(1)), each affected individual (s. 10.1(3)), and any other organization or government institution that may be able to reduce the risk, for example a payment processor or the police (s. 10.2; OPC guidance). |
| When | Promptly ("avec diligence", s. 3.5). Notice to the people may wait only so long as telling them could hamper an investigation into a crime or offence (s. 3.5). | As soon as feasible after deciding the breach happened (ss. 10.1(2), 10.1(6)). |
| What the regulator's notice holds | In writing, with (Reg. s. 3): the business's name and any Quebec business number; a contact person; a description of the information (or why it can't be described yet); the circumstances and cause, if known; when it happened and when we learned of it; the number of people concerned, and how many are in Quebec; why we found a risk of serious injury; what we did or will do to tell the people, and when; what we did or will do to reduce the harm and stop it happening again; and whether a regulator outside Quebec was told. Anything learned later goes to the CAI promptly (Reg. s. 4). | In writing, by any secure means (Reg. s. 2): the circumstances and cause, if known; when it happened; the information involved; the number of people; what we did to reduce the harm; how we told or will tell the people; and a contact person. Later facts may be added. |
| What the person's notice holds | (Reg. s. 5) the information concerned; a short description of what happened; when it happened, or roughly; what we did or will do to reduce the risk; what they can do to protect themselves; and who to contact for more. | (Reg. s. 3) the same items, with enough for them to understand what it means for them (s. 10.1(4)). |
| How the person is told | Directly. A public notice instead only when a direct one would likely increase the harm, would cause us undue hardship, or we have no way to reach them; a public notice may also come first when the harm needs fast action, followed by direct notices (Reg. s. 6). | Directly: in person, phone, mail, email, or another way a reasonable person would think fit (Reg. s. 4). Indirectly only on the same three grounds (Reg. s. 5). |
| How it reaches the regulator | Through the CAI's confidentiality incident page and form (https://www.cai.gouv.qc.ca, "Incidents de confidentialité"). The exact form wasn't checked for this draft. | The OPC's PIPEDA breach report form (linked from the OPC guidance above). |
| Record | Every incident, serious or not, in this register; kept at least 5 years from when we learned of it; the CAI can ask for a copy (s. 3.8; Reg. ss. 7, 8). | Every breach, reported or not, kept 24 months from when we decided it happened; the OPC can ask for it (s. 10.3; Reg. s. 6). |

Runout keeps one register for both, so each entry is kept **5 years** (the longer of the two).

**Never sent by the agent team.** Every notice to a regulator, a person or another organization is Sunny's to send, after a lawyer has read it. The team only drafts.

## Response runbook

Do the steps in order, but start step 1 the moment anyone thinks something may have happened. Write times in Toronto time.

### 1. Say so and start the entry (minutes)

- Tell Sunny right away, in plain words: what was seen, where, when. No personal information in the message (say "phone numbers of one event's players", not the numbers).
- Open a register entry below with the date found and a short title. An entry is cheap; a missing one is a breach of s. 3.8.

### 2. Contain (first hour)

Take reasonable steps to reduce the risk of injury and stop it spreading (s. 3.5). Examples:

- turn the screen or route off, revert the commit, or put the event or page behind its key again;
- rotate any exposed key (Supabase, Stripe, Vercel, Sentry) and sign out affected sessions; ask the director to make a new director link;
- remove the exposed file or post, ask the person who got it by mistake to delete it, and note their answer;
- keep the evidence: logs, the commit, screenshots without the personal data in them.

Production changes are Sunny's (team rule). The agent team contains in non-production and gives Sunny the exact steps for production.

### 3. Assess the risk (same day)

Fill the entry's risk section with the person in charge (s. 3.7). Ask:

- **Sensitivity.** What was involved? For Runout: names alone and match results are low; phone numbers, emails and anything tied to a minor are higher; payment or health details, a home address, or a sign-in secret are high.
- **Consequences.** What could someone do with it? Unwanted contact, harassment, phishing, account takeover, fraud, humiliation (the CAI guide lists unwanted solicitation, identity theft and fraud, psychological distress, discrimination, harassment and manipulation).
- **Likelihood of misuse.** Who got it (a known director, the public, an unknown attacker)? Was it actually looked at or copied? Was it encrypted? Has it been taken back? Is there any sign it is being used?

Write the answer as **serious / not serious** for Quebec and **real risk of significant harm: yes / no** for PIPEDA, with the reasons. When in doubt, ask the lawyer before deciding "no".

### 4. Notify (promptly, if serious)

If either threshold is met:

1. The team drafts the CAI notice, the OPC report and the people's notice from the tables above, with no more personal information than needed.
2. The lawyer reads them.
3. Sunny sends them: CAI and OPC by their forms; each person directly (Runout has an account email for account holders; for sign-ups only a director holds phone numbers, so how to reach them is a lawyer question). Public notice only on the grounds above.
4. Tell any organization that can reduce the harm (PIPEDA s. 10.2; in Quebec s. 3.5 allows it), for example Stripe for payment data. Give it only the personal information it needs for that, and the person in charge records each such communication in the entry (s. 3.5).
5. Record the dates each notice went out.

### 5. Record and prevent (within a week)

- Finish the entry: measures taken, notice dates, why public notice was or wasn't used.
- Fix the cause, add a test that fails on the old code, and write a lesson in the team's lessons file so it doesn't happen again (s. 3.5: steps so that a similar incident doesn't happen).
- Send the CAI anything new learned after its notice (Reg. s. 4).

## What each entry holds

Keep entries free of personal information: describe kinds of information and counts, never names, emails, phone numbers or keys. One entry per incident, newest first.

```md
### INC-YYYY-NNN: <short title, no personal information>

- Found: <date and time, Toronto>, by <role>
- Happened: <date or approximate period>          (Reg. s. 7(3); SOR/2018-64 s. 6)
- Became aware: <date>                             (Reg. s. 7(4); the 5-year clock starts here)
- Kind: access / use / communication / loss / other breach (s. 3.6)
- Information involved: <kinds, e.g. "phone numbers and display names of one event's sign-ups">, or why it can't be described yet (Reg. s. 7(1))
- What happened: <short description> (Reg. s. 7(2))
- People concerned: <number or approximate number> (Reg. s. 7(5)); in Quebec: <number or unknown> (for the CAI notice, Reg. s. 3(7))
- Contained by: <steps and when>
- Risk of serious injury (Quebec): serious / not serious. Why: <sensitivity, consequences, likelihood> (Reg. s. 7(6); s. 3.7). Person in charge consulted: <date>
- Real risk of significant harm (PIPEDA): yes / no. Why: <sensitivity, probability of misuse>
- Notices (only if serious): CAI <date>; OPC <date>; people <date, how>; public notice <yes/no, why>; other organizations told <who, date> (Reg. s. 7(7); PIPEDA s. 10.2)
- Told to reduce the risk (Quebec, s. 3.5): <person or body, which personal information and why it was needed, date>; recorded by the person in charge: <date>
- Measures to reduce harm and stop it happening again: <short description> (Reg. s. 7(8))
- Lawyer reviewed: <date or "not needed: not serious and no doubt">
- Keep until: <became aware + 5 years>
```

## Entries

No entries yet. This register starts on 2026-12-26 and doesn't look back at anything before that date; whether anything earlier needs an entry is open question 4.

## Open questions for the lawyer

1. Which law applies to whom: Runout is run from Ontario (PIPEDA for its commercial activity) and has players and halls who may live or play in Quebec (Law 25). Do both apply to the same incident, and does one notice per regulator do?
2. Is "the highest authority in the business" Sunny personally, and should he delegate the person-in-charge role in writing? What title and contact details must be published, and where?
3. For sign-ups, Runout itself doesn't hold a way to reach the player (the director's sign-up list has their phone or email). Who sends the notice then: Runout, the director, or both? Is that a public-notice case?
4. Does anything before 2026-12-26 need an entry (for example test data on staging, or keys seen by the agent team)? Staging holds made-up demo data only, to our knowledge.
5. Can the register live in the private code repository (git keeps every version forever), or should it live somewhere entries can be removed after 5 years?
6. Incidents at a provider (Supabase, Vercel, Sentry, Stripe, Expo) that touch Runout's data fall under s. 18.3: a provider that holds personal information for Runout under a mandate or service contract must have it in writing, with the measures it takes to protect the information, use it only for the contract and not keep it after; and it must tell Runout's person in charge without delay of any violation or attempted violation of confidentiality, and let them verify. That gives a check for each provider's DPA: written terms, those measures, notice without delay, a right to verify. Open: is each provider's standard DPA enough for s. 18.3, and should a provider's incident be entered here as Runout's own? Our reading says yes to the second, but it isn't checked.
