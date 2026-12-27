# Decision records

Every non-obvious decision, assumption, open question, verdict, defect that changes direction, and process miss gets a short record here, in the pull request where it happens. Together with issues and pull request comments, this is the trail Sunny reads to see which part of the agent team is working and which isn't ([docs/process/workflow.md](../process/workflow.md#the-trail)).

The Coordinator mirrors new records into the Notion "Agent decision log" (https://app.notion.com/p/43547b329109814b908ec4a4007d1cef) each round. The files here are the source of truth; only the Coordinator or project lead writes to Notion, including closing decisions on the Waiting on Sunny page ([0007](0007-process-miss-decisions-not-closed.md)).

## When to write one

- **decision**: a choice a reviewer might question (data model, rule interpretation, trade-off, library, naming that matters).
- **assumption**: something you took as true without confirming (how directors run a night, what a field means). Say how to check it.
- **question**: something only Sunny or the PM can answer. Write down the assumption you are building on meanwhile; only a major question stops work. Also ask it in the issue, and label it `needs-sunny` if it is his and major.
- **defect**: a defect that changed the plan or the design (ordinary defects are just issues).
- **verdict**: a reviewer or QA call that sets a precedent ("we accept X for now because Y").
- **process-miss**: something reached Sunny that a stage should have caught. Says which stage and what changes.
- **process**: how the team works.

## Size

Every record has a size, from Sunny's rule (Dec 13): "For smaller decisions you can follow that and document it, for medium decisions you can assume and inform me and continue, for major decisions that require urgent answers and not getting one might mean going down the wrong path and require a lot of rebuilding you can stop and ask me to answer."

- **small**: decided and documented; work goes on.
- **medium**: assumed and documented; work goes on. The Coordinator sends every new medium record to Sunny in one batch each round.
- **major**: urgent, and a wrong guess means heavy rebuilding. That piece of work stops; the record is a `question`, the issue gets `needs-sunny`, and the Coordinator asks Sunny at once.

Business-logic questions are medium at most, unless they shape the data model or would be a breaking change (for example which pool formats to support): those are major.  See [workflow.md](../process/workflow.md#decisions-small-medium-major).

## Format

File name: `NNNN-short-name.md`, numbered in order. Copy [0000-template.md](0000-template.md). Never renumber; if a record is replaced, add a new one and set the old one's status to `superseded by NNNN`.

| Field | What goes in it |
|---|---|
| id | `NNNN`, same as the file name |
| date | `YYYY-MM-DD` |
| role | PM, Engineer, Reviewer, Backend QA, UI QA, Coordinator, or Sunny |
| type | decision, assumption, question, defect, verdict, process-miss, process |
| size | small, medium or major (required) |
| status | proposed (its pull request hasn't merged, or it waits on Sunny), accepted, superseded by NNNN, answered |
| context | what prompted it, in two or three sentences |
| decision | what was decided (or assumed, asked, found) |
| alternatives | what else was considered and why not |
| consequences | what this makes easier or harder, and what to watch |
| links | issues, pull requests, comments, other records |

Keep each record short enough to read in a minute.

## Index

| id | type | size | status | title |
|---|---|---|---|---|
| [0001](0001-github-is-the-channel.md) | process | medium | accepted | GitHub issues and PR comments are the agent communication channel |
| [0002](0002-sign-offs-are-comments.md) | process | medium | accepted | Sign-offs are role-tagged PR comments tied to the head SHA |
| [0003](0003-migration-numbers.md) | decision | small | accepted | Migration numbers 0006 to 0009, Phase 3 from 0010 |
| [0004](0004-process-miss-team-signup.md) | process-miss | medium | accepted | Team events showed "Sign-up open" with no way to sign up |
| [0005](0005-team-signup-design.md) | decision | medium | proposed | Team sign-up requests live in their own table |
| [0006](0006-logic-in-repo.md) | decision | major | accepted (slice 1 notes proposed) | Business logic moves out of the database into the repo |
| [0007](0007-process-miss-decisions-not-closed.md) | process-miss | medium | accepted | Decisions weren't closed after they shipped, so Sunny was asked again |
| [0008](0008-project-leads.md) | process | medium | accepted | One persistent project lead per project |
| [0009](0009-non-prod-autonomy.md) | decision | medium | accepted | Non-prod environments are ours; production stays Sunny's |
| [0010](0010-weekly-cleanup.md) | process | medium | accepted | A weekly cleanup pull request into `dev` |
| [0011](0011-empty-queue-work.md) | process | medium | accepted | Weekly review sitting, and what the team does when the build queue is empty |
| [0012](0012-ci-minutes.md) | process | medium | accepted | Fit CI into the free plan's Actions minutes |
| [0015](0015-results-export.md) | decision | medium | proposed | Results export (games list, standings, summary) made on the director's device; button says "games list (CSV)" until Fargo's format is checked |
| [0016](0016-follow-player.md) | decision | small | proposed | Follow a player on the live view: wording, what counts as a call, where the card sits |
| [0017](0017-check-in-at-the-door.md) | decision | small | proposed | Check-in at the door: "here" is the player list, Start rereads sign-ups and asks, double taps count once |
| [0019](0019-lost-reply.md) | decision | medium | proposed | A save whose reply was lost is sent again before the next change |
| [0033](0033-accounts-area.md) | decision | medium | proposed | Player accounts: data model, roles, what stays in Supabase Auth, retention |
| [0034](0034-venue-finder-area.md) | decision | medium | proposed | Venue finder: public venue profiles apart from venue.venues, owners and moderation, staff-posted events, public read limits |
| [0035](0035-push-tokens.md) | decision | medium | proposed | Push tokens: saved with the sign-up's code, kept until withdrawn, event over or 30 days; each notification claimed once; not on staging until F-3 |
| [0036](0036-hall-page-venue-account-link.md) | decision | medium | assumed | Link a hall page to the venue account behind its membership plans (#344) |
| [0039](0039-team-signups-on-dev.md) | decision | small | assumed | Team sign-up (#80) brought up to date with dev: migration 0226, no team requests on a cancelled event |
| [0040](0040-signup-corrections.md) | decision | medium | assumed | A director corrects a sign-up's or a team request's details: not locked after the finish, only the sign-up's own fields change (never its person), team corrections through a rate-limited route, audit log names the fields only (migration 0230) |
| [0041](0041-get-my-events-back.md) | assumption | medium | proposed | Get my events back: an account owns what it links, a new device gets its own keys, devices can be removed |
| [0042](0042-change-sign-in-email.md) | decision | medium | assumed | Change the sign-in email: Supabase Auth's own flow through the server (limit, spacing, audit), a taken address answered like a sent one, cancel clears Supabase's fields (0233) |
| [0043](0043-league-operator-on-phone.md) | assumption | medium | assumed | Run a league from the phone: every web operator journey on the same routes, device keys only (tied to the account that got them), make a league by claim then recover, no roster or phone numbers shown |
| [0045](0045-run-this-again.md) | assumption | medium | assumed | Run this again: a finished or past event's settings on a new date, reviewed first; sign-ups and hall like last time; new key and link (co-directors get the new one); nothing of the old event's people copied |
| [0046](0046-claim-past-results.md) | decision | medium | assumed | A walk-in claims their past results with a one-time code the event's director shows in person; sign-ups link from their own phone; one account per record; director or admin removes a wrong link (0239) |
| [0048](0048-next-season.md) | assumption | medium | assumed | Start next season: same settings, divisions by name, teams with their captain code and players on record; never results, join or leave codes; only from a season that has started; nobody told |
| [0049](0049-phone-hall-tools.md) | decision | medium | assumed | Hall owners and staff get the web's hall tools on the phone through the same routes and roles: plans, members, staff, invites, hall page, and the /venue-invite link; Me shows them only to people with a venue, a hall page or an invite waiting |
| [0050](0050-event-at-a-hall.md) | assumption | medium | assumed | A director puts their own event at a hall from the event (web and phone): the hall's owner or manager at once, anyone else on the hall's yes in the apps; nobody told who asked; every step audited with ids only (0243) |
| [0053](0053-last-owner-account-delete.md) | decision | medium | assumed | A venue account's only owner: the account delete is refused, naming the venues, and the account pages show the way through (hand it on, or delete a venue account that keeps nothing); the retention run skips and logs a queued delete that can't finish (0246) |
