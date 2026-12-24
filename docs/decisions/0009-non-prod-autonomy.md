# 0009: Non-prod environments are ours; production stays Sunny's

- **id:** 0009
- **date:** 2026-12-13
- **role:** Sunny
- **type:** decision
- **size:** medium
- **status:** accepted

## Context

Until Dec 13 every Supabase change, staging included, waited on Sunny's approval, and non-prod setup steps (a staging login, an env var on `runout-dev`, Stripe test keys) went onto the Notion Waiting on Sunny page. Sunny found he was doing admin work after every piece of work just to unblock the team, and asked for full autonomy on everything that isn't production.

## Decision

Decided by Sunny (Dec 13), in his words: "I really don't care about you touching local anything, you can alter the db and change any configs or env variables in vercel or supabase or stripe and you can do everything you want in the sandbox/testing environments. The only thing you can't do is touch prod."

- **Ours, without asking:** anything local; the staging Supabase project (`runout_local`, id `wqctskqgnrhqljthjxus`): schema, migrations, roles and logins, settings, made-up data; the `runout-dev` Vercel project: settings and env vars; Stripe test mode: keys, products, webhooks, settings; `dev` and `agent/` branches (changes reach `dev` only through pull requests on a green gate, as before).
- **Still Sunny's:** the live Supabase project (`runout`, id `bjoxyyokiughtvhoiijn`) by any route; the live `runout` Vercel project; Stripe live mode and live keys; merging into `main`; real money; contacting real people.
- **Never print secrets.** Keys and connection strings go straight into the place that uses them, never into chat, comments, logs, commits or records.
- **Non-prod setup steps leave Waiting on Sunny.** We do them and log each one in the Notion Agent decision log (what, where, why, how to undo it), written by the Coordinator or project lead, plus a line in the pull request or issue it serves.
- Applying a merged migration to staging no longer waits for the approval note; its pull request comment (migrations applied, md5 check, advisors) is the log.

Assumed (medium) while writing this down:

- GitHub repository settings and secrets (branch protection, Actions secrets such as `STAGING_MIGRATIONS_RO_URL` for #150) aren't an environment Sunny named, and they sit next to `main`, so they stay his until he says otherwise. The staging login behind that secret is ours to create.
- A new paid service or account, or a paid plan upgrade (for example lifting the Vercel free-plan daily build limit), stays his: that's money, not an environment.
- When it isn't clear whether a project, key or URL is staging or live, treat it as live and ask.

## Alternatives

- **Keep approval for staging Supabase changes:** safe but slow, and it is the admin work Sunny asked to drop.
- **Approve each non-prod step in a batch:** still puts him in the loop for things he said he doesn't care about.

## Consequences

- Staging setup for logic migration slice 1 (the `runout_server` login and `RUNOUT_DATABASE_URL` on `runout-dev`), the staging login for #150, and the staging sign-in and Stripe test keys for the venue preview are ours to do; the Coordinator or project lead moves them off Waiting on Sunny.
- The trail for non-prod changes moves from Sunny's approvals to the decision log; a non-prod change with no log entry is a `process-miss`.
- Dec 14: Sunny finished the audit setup that stays his (GitHub secrets, `dev` as the default branch, the Supabase connector limited to staging), and there is no live database login for agents, so live database changes are his to run by hand from the release checklist (AGENTS.md, "Environments as of Dec 14").
- Watch the line between staging and live: a wrong project id or key would touch real tournaments. AGENTS.md "Databases" still forbids the live project by any route.

## Links

- AGENTS.md "Non-prod environments are ours", "Asking Sunny to approve something", "Databases"; docs/process/roles.md; docs/process/workflow.md "Merge to dev"
- LEAD.md; Notion: Agent decision log entry "Non-prod environments are ours"
- #200, #189 (slice 1 staging setup), #150
