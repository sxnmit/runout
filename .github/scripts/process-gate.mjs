// The process gate: a pull request into dev may merge only when its description is
// filled in and the right roles have signed off on its current head commit.
// The rules are in docs/process/workflow.md; this file is the machine half of them.
// Run by .github/workflows/process-gate.yml and process-gate-comment.yml; no packages, only Node.
//
//   node process-gate.mjs check   reads the pull request, its files and comments, syncs the
//                                 needs-ui-qa / needs-backend-qa labels, writes the job summary
//                                 and exits 1 when the gate is not met
//   node process-gate.mjs rerun   after a sign-off comment, re-runs the latest gate run for the
//                                 pull request, so its check turns green or red
//   node process-gate.mjs local <PR>
//                                 the same check on this machine, reading through `gh api` (no token
//                                 variable, writes nothing, no labels). Actions has no minutes for dev,
//                                 so the Merger runs this from a dev checkout right before a merge into
//                                 dev and refuses one that doesn't print "passed" (LEAD.md, The local gate).
//
// Environment: GH_TOKEN, REPO (owner/name), PR (number), GITHUB_STEP_SUMMARY (optional);
// for rerun also COMMENT_BODY and COMMENT_BODY_BEFORE (the comment now and before an edit).
//
// The script never checks out or runs the pull request's code: it reads the pull request only
// through the API. That is what makes it safe to run on pull_request_target, where the workflow
// and this script always come from the base branch and the token can write labels.
// Everything above main() is pure and tested in process-gate.test.mjs.

import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Level-two headings every description needs, in the pull request template's order. */
export const REQUIRED_SECTIONS = [
  "Ticket",
  "Before",
  "After",
  "How",
  "Decisions and assumptions",
  "Test evidence",
  "Local gate",
  "Browser proof",
  "Sign-offs",
];

/** Sections that must exist but whose text is not checked (the sign-offs live in comments). */
const PRESENCE_ONLY = new Set(["Sign-offs"]);

export const ROLES = ["Reviewer", "UI QA", "Backend QA"];

/** Only people with a stake in the repository can sign off; anyone else's comment is ignored. */
const TRUSTED = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

/** A bot or app account: GitHub marks them `type: "Bot"` and reserves the `[bot]` login suffix for them. */
const isBot = (c) => c.user?.type === "Bot" || /\[bot\]/i.test(c.user?.login ?? "");

/**
 * Who wrote a comment, for the gate: "person" (a human account that is the owner, a member or a
 * collaborator) or null. Bots never count, whatever their login or author_association: automated
 * sign-offs (claude[bot] from PR #142's Reviewer and UI QA, github-actions[bot] from its Backend QA)
 * are advisory for now. Bot trust is to land with #142 together with a check that each bot sign-off's
 * run belongs to the workflow for its role, ran for this pull request and on its head. Decision 0002.
 */
export function signerOf(c) {
  if (isBot(c)) return null;
  return TRUSTED.has(c.author_association) ? "person" : null;
}

/** GitHub's `/pulls/{n}/files` lists at most this many files, however many the pull request changes. */
export const MAX_LISTED_FILES = 3000;

// Path rules. They fail closed: a file needs QA unless a rule below says it doesn't.
// Order: test-only, then exempt, then "both", then the UI and backend lists; a file that
// matches none of them is unclassified and needs both sign-offs until someone adds a rule.

/** Tests, test stand-ins and test runner config, at a package root. They change no behaviour by themselves. */
const TEST_ONLY = [
  /^(apps|packages)\/[^/]+\/(tests?|e2e|__tests__)\//,
  /^(apps|packages)\/[^/]+\/playwright\.config\.[cm]?[jt]s$/,
  /\.(test|spec)\.[cm]?[jt]sx?$/,
];

/** Files that change nothing a person sees or the server does: process, docs, CI, lint and type settings. */
const EXEMPT = [
  /^docs\//,
  /^\.github\//,
  /\.md$/i,
  /(^|\/)\.git(ignore|attributes)$/,
  /(^|\/)\.env\.example$/,
  /(^|\/)eslint\.config\.[cm]?[jt]s$/,
  /(^|\/)tsconfig(\.[\w-]+)?\.json$/,
  /^apps\/[^/]+\/scripts\/vercel-ignore\.sh$/, // Vercel's Ignored Build Step: decides whether a deployment builds, like CI
];

/** Files that reach every screen and every server call: dependencies, build and app config, shared client logic. */
const BOTH = [
  /(^|\/)package\.json$/,
  /^package-lock\.json$/,
  /^turbo\.json$/,
  /^apps\/[^/]+\/next\.config\.[cm]?[jt]s$/,
  /^apps\/[^/]+\/vercel\.json$/, // can set headers, redirects, rewrites and crons for the deployed app, like next.config
  /^apps\/[^/]+\/(middleware|proxy)\.[jt]s$/,
  /^apps\/[^/]+\/lib\//, // the director's local store and cloud saves, the sign-up calls
  /^apps\/[^/]+\/app\/(.+\/)?actions\.[jt]sx?$/, // server actions: called from a screen, run on the server
  /^apps\/mobile\/app\.json$/,
];

/** Paths a player, captain, director or venue staff member sees or touches. */
const UI_PATHS = [
  /^apps\/[^/]+\/app\//,
  /^apps\/[^/]+\/components\//,
  /^apps\/[^/]+\/public\//,
  /^apps\/mobile\/(App\.tsx|index\.ts)$/,
  /^packages\/ui\//,
  /\.css$/,
];

/** Paths that store, check or serve data. */
const BACKEND_PATHS = [
  /^packages\/(db|api|mcp|domain)\//,
  /(^|\/)migrations\//,
  /^apps\/[^/]+\/app\/(.+\/)?route\.[jt]sx?$/,
  /^apps\/[^/]+\/app\/api\//,
  /^apps\/[^/]+\/instrumentation(-client)?\.[jt]s$/,
  /^apps\/[^/]+\/sentry\.[a-z.]+\.ts$/,
];

/** A route handler draws nothing, so it needs Backend QA only. */
const NOT_UI = [/^apps\/[^/]+\/app\/(.+\/)?route\.[jt]sx?$/, /^apps\/[^/]+\/app\/api\//];

/** Files that make up the gate itself; a change to them is called out for the Reviewer. */
const GATE_FILES = [/^\.github\/workflows\/process-gate/, /^\.github\/scripts\/process-gate/, /^\.github\/pull_request_template\.md$/];

const matches = (patterns, file) => patterns.some((p) => p.test(file));

/**
 * Which sign-offs one file calls for, and the rule that decided it:
 * test, exempt, both, matched (by the UI or backend list) or unclassified (needs both).
 */
export function classifyFile(file) {
  if (matches(TEST_ONLY, file)) return { ui: false, backend: false, rule: "test" };
  if (matches(EXEMPT, file)) return { ui: false, backend: false, rule: "exempt" };
  if (matches(BOTH, file)) return { ui: true, backend: true, rule: "both" };
  const ui = matches(UI_PATHS, file) && !matches(NOT_UI, file);
  const backend = matches(BACKEND_PATHS, file);
  if (ui || backend) return { ui, backend, rule: "matched" };
  return { ui: true, backend: true, rule: "unclassified" };
}

/** Which sign-offs the changed files call for. */
export function classify(files) {
  const each = files.map((f) => ({ file: f, ...classifyFile(f) }));
  return {
    ui: each.some((f) => f.ui),
    backend: each.some((f) => f.backend),
    // "Process" may stand in for an issue only when every file is exempt or a test outside apps/ and packages/.
    product: each.some((f) => f.ui || f.backend || /^(apps|packages)\//.test(f.file)),
    gate: files.some((f) => matches(GATE_FILES, f)),
    unclassified: each.filter((f) => f.rule === "unclassified").map((f) => f.file),
  };
}

/** A heading's name as the template spells it, so `## before:` and `## Before` read the same. */
const canonicalHeading = (name) => {
  const plain = name.replace(/\s*:\s*$/, "").replace(/\s+/g, " ").trim();
  return REQUIRED_SECTIONS.find((s) => s.toLowerCase() === plain.toLowerCase()) ?? plain;
};

/**
 * The text under each `## Heading`, keyed by heading. Headings inside code fences don't count.
 * Template headings are matched without case or a trailing colon; deeper headings stay inside their section.
 */
export function parseSections(body) {
  const sections = new Map();
  let current = null;
  let fence = false;
  for (const line of (body ?? "").replace(/\r\n?/g, "\n").split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const heading = !fence && line.match(/^##\s+(.+?)\s*#*\s*$/);
    if (heading) {
      current = canonicalHeading(heading[1]);
      if (!sections.has(current)) sections.set(current, []);
      continue;
    }
    if (current) sections.get(current).push(line);
  }
  return new Map([...sections].map(([k, v]) => [k, v.join("\n")]));
}

const stripComments = (text) => text.replace(/<!--[\s\S]*?-->/g, "");

/** Sections where "None" is a real answer; everywhere else it means the section was skipped. */
const NONE_ALLOWED = new Set(["Decisions and assumptions"]);

/**
 * True when a section still holds only the template's guidance or a stand-in like TODO.
 * "None" counts as filled in only when `section` is one where it is a real answer.
 */
export function isPlaceholder(text, section) {
  const left = stripComments(text ?? "").trim();
  if (!left) return true;
  if (/^none\.?$/i.test(left)) return !NONE_ALLOWED.has(section);
  return /^(todo|tbd|tbc|wip|tk|n\/?a|-+|\.{2,}|_+|\?+|xxx+|fill (this )?in\b.*)$/i.test(left);
}

/**
 * Whether the "Local gate" section carries a passing local gate block for this exact head
 * (.github/scripts/local-gate.sh prints it; LEAD.md, "The local gate"). Returns a problem, or null.
 */
export function localGateProblem(text, headSha) {
  const left = stripComments(text ?? "");
  const verdict = left.match(/Local gate:\s*(passed|failed)\b/i);
  const head = left.match(/^\s*Head:\s*([0-9a-f]{40})\b/im);
  if (!verdict) return 'paste the block .github/scripts/local-gate.sh printed (it starts "Sign-off: Local gate: passed")';
  if (!head) return 'the block needs its "Head: <40-character sha>" line';
  if (head[1] !== headSha) return `the gate ran on ${head[1].slice(0, 7)}, but the head is ${headSha.slice(0, 7)}; run .github/scripts/local-gate.sh on the head and paste the new block`;
  if (verdict[1].toLowerCase() !== "passed") return "the local gate failed on this head";
  return null;
}

/** Issue numbers named in the Ticket section: `#12`, `Closes #12`, or a link to issue 12 in this repo. */
export function findIssueRefs(text, repo) {
  const clean = stripComments(text ?? "");
  const refs = new Set();
  for (const m of clean.matchAll(/(^|[^\w/&])#(\d+)\b/g)) refs.add(Number(m[2]));
  const escaped = repo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const m of clean.matchAll(new RegExp(`https://github\\.com/${escaped}/issues/(\\d+)`, "gi"))) refs.add(Number(m[1]));
  return [...refs];
}

/** True when the Ticket section says `Process` (process or docs-only infrastructure, no issue). */
export const saysProcess = (text) => /^process\b/i.test(stripComments(text ?? "").trim());

/**
 * Reads one comment as a sign-off. Returns null when it is not trying to be one, and
 * { error } when it starts with `Sign-off:` but breaks the format, so the summary can say why.
 *
 *   Sign-off: Reviewer: approved          (or: changes requested)
 *   Head: <full 40-character commit sha>
 *   <at least one line saying what was checked>
 */
export function parseSignoff(text) {
  const lines = (text ?? "").replace(/\r\n?/g, "\n").split("\n").map((l) => l.trim());
  const start = lines.findIndex((l) => l !== "");
  if (start < 0 || !/^sign-?off\s*:/i.test(lines[start])) return null;
  // The block local-gate.sh posts is read from the Local gate section (localGateProblem), not as a sign-off.
  if (/^sign-?off\s*:\s*local gate\s*:/i.test(lines[start])) return null;
  const first = lines[start].match(/^sign-?off\s*:\s*(.+?)\s*:\s*(approved|changes requested)\s*\.?$/i);
  if (!first) return { error: `the first line must be "Sign-off: <role>: approved" or "Sign-off: <role>: changes requested", got "${lines[start]}"` };
  const role = ROLES.find((r) => r.toLowerCase() === first[1].replace(/\s+/g, " ").toLowerCase());
  if (!role) return { error: `unknown role "${first[1]}"; use one of ${ROLES.join(", ")}` };
  const head = (lines[start + 1] ?? "").match(/^head\s*:\s*`?([0-9a-f]{40})`?$/i);
  if (!head) return { error: `the second line must be "Head: <full 40-character commit sha>"` };
  const rest = lines.slice(start + 2);
  // `Role: <role>` (who posted it) and `Lesson (<role>): ...` (for the weekly retro) may sit at the
  // end in either order. Neither says what was checked, and a Role line must name the signing role,
  // so an Engineer can't sign its own pull request by typing another role's first line.
  for (const l of rest) {
    const signer = l.match(/^role\s*:\s*(.+?)\s*\.?$/i);
    if (signer && signer[1].replace(/\s+/g, " ").toLowerCase() !== role.toLowerCase()) {
      return { error: `"${l}" doesn't match "Sign-off: ${role}"; sign only as the role you hold (an Engineer never signs)` };
    }
  }
  const checked = rest.filter((l) => !/^role\s*:/i.test(l) && !/^lesson\s*\(/i.test(l));
  if (!checked.join("").trim()) return { error: "a sign-off needs at least one line after Head saying what was checked" };
  const body = rest.join("\n").trim();
  return { role, verdict: first[2].toLowerCase(), head: head[1].toLowerCase(), body };
}

/**
 * The verdict that counts for each role on this head commit: the latest trusted sign-off
 * naming that commit. Sign-offs for older commits, malformed ones and edited ones are listed apart.
 * An edited sign-off never counts: editing an old approval to name a new head would skip the review.
 * It also blocks its role (verdict "edited") until a newer, unedited sign-off from that role:
 * skipping it would let an edited "changes requested" bring back the approval before it.
 *
 * Trusted means a person with a stake in the repository (see signerOf). Sign-offs from bots are
 * listed in `refused`, so the summary can say they were read and set aside.
 */
export function currentSignoffs(comments, headSha) {
  const head = headSha.toLowerCase();
  const latest = {};
  const stale = [];
  const malformed = [];
  const edited = [];
  const refused = [];
  const ordered = [...comments].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || a.id - b.id);
  for (const c of ordered) {
    const s = parseSignoff(c.body);
    if (!s) continue;
    if (!signerOf(c)) {
      if (isBot(c)) refused.push({ login: c.user?.login ?? "", url: c.html_url, why: "automated sign-offs are advisory and don't count yet (decision 0002)" });
      continue;
    }
    if (c.updated_at && c.created_at && c.updated_at !== c.created_at) {
      edited.push({ role: s.role, url: c.html_url });
      if (s.role) latest[s.role] = { verdict: "edited", url: c.html_url };
      continue;
    }
    if (s.error) {
      malformed.push({ url: c.html_url, error: s.error });
      continue;
    }
    if (s.head !== head) {
      stale.push({ role: s.role, head: s.head, url: c.html_url });
      continue;
    }
    latest[s.role] = { verdict: s.verdict, url: c.html_url };
  }
  return { latest, stale, malformed, edited, refused };
}

/**
 * What one `GET /issues/{n}` answer means for the gate: { exists, pullRequest }, or
 * { exists: false, unreadable } when GitHub wouldn't say (403, a server error, no answer).
 * A 404 is "no such issue": the gate's token has `issues: read`, so it isn't a permissions problem.
 */
export function issueFromResponse({ status, data }) {
  if (status >= 200 && status < 300) return { exists: true, pullRequest: Boolean(data?.pull_request) };
  if (status === 404 || status === 410) return { exists: false, pullRequest: false };
  return { exists: false, pullRequest: false, unreadable: status ? `HTTP ${status}` : "no answer from GitHub" };
}

/**
 * The whole gate. `issues` maps each issue number the Ticket section names to
 * { exists, pullRequest, unreadable? } as read from GitHub (see issueFromResponse).
 * `changedFiles` is the pull request's own count (`changed_files`); when GitHub listed fewer files
 * than that, the gate fails rather than classify a partial list (a file past the cut could need QA).
 */
export function evaluate({ body, files, comments, headSha, repo, issues = {}, changedFiles = files.length, base = "dev" }) {
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok, detail });
  const sections = parseSections(body);
  const kinds = classify(files);

  for (const name of REQUIRED_SECTIONS) {
    if (!sections.has(name)) add(`Section "${name}"`, false, `missing; add a "## ${name}" heading (see .github/pull_request_template.md)`);
    else if (!PRESENCE_ONLY.has(name) && isPlaceholder(sections.get(name), name)) add(`Section "${name}"`, false, "still the template's placeholder; fill it in");
    else add(`Section "${name}"`, true, "filled in");
  }

  // The local gate is the check for dev; pull requests into main are checked by GitHub Actions.
  const gate = sections.get("Local gate");
  if (base !== "main" && gate !== undefined && !isPlaceholder(gate, "Local gate")) {
    const problem = localGateProblem(gate, headSha);
    add("Local gate passed on the head", !problem, problem ?? `passed on ${headSha.slice(0, 7)}`);
  }

  const ticket = sections.get("Ticket");
  if (ticket !== undefined && !isPlaceholder(ticket)) {
    const refs = findIssueRefs(ticket, repo);
    const real = refs.filter((n) => issues[n]?.exists && !issues[n]?.pullRequest);
    const unreadable = refs.filter((n) => issues[n]?.unreadable);
    if (real.length) add("Ticket links an issue", true, real.map((n) => `#${n}`).join(", "));
    else if (unreadable.length) {
      const what = unreadable.map((n) => `#${n} (${issues[n].unreadable})`).join(", ");
      add("Ticket links an issue", false, `the gate couldn't read ${what}. This is a problem with the gate, not this pull request: its job needs \`issues: read\` in .github/workflows/process-gate.yml; once it has that, re-run the gate`);
    }
    else if (saysProcess(ticket) && !kinds.product) add("Ticket links an issue", true, "Process work: no product code or dependency changes");
    else if (saysProcess(ticket)) add("Ticket links an issue", false, '"Process" is only for changes that need no QA (docs, .github, lint and type settings) and touch nothing under apps/ or packages/; this pull request changes product code or dependencies, so it needs an issue');
    else if (refs.length) add("Ticket links an issue", false, `${refs.map((n) => `#${n}`).join(", ")} is not an open or closed issue in ${repo} (a pull request does not count)`);
    else add("Ticket links an issue", false, `name the issue as #N or https://github.com/${repo}/issues/N`);
  }

  if (changedFiles > files.length) {
    add("Changed files listed", false, `this pull request changes ${changedFiles} files but GitHub listed only ${files.length} (it lists at most ${MAX_LISTED_FILES}), so the gate can't see which sign-offs the rest need; split the pull request`);
  }

  const { latest, stale, malformed, edited, refused } = currentSignoffs(comments, headSha);
  const needed = ["Reviewer", ...(kinds.ui ? ["UI QA"] : []), ...(kinds.backend ? ["Backend QA"] : [])];
  const why = { Reviewer: "every pull request", "UI QA": "user-facing or shared files changed", "Backend QA": "data, API, MCP, rules or shared files changed" };
  for (const role of needed) {
    const s = latest[role];
    const name = `Sign-off: ${role} (${why[role]})`;
    if (s?.verdict === "approved") add(name, true, `approved for ${headSha.slice(0, 7)} (${s.url})`);
    else if (s?.verdict === "edited") add(name, false, `the latest ${role} sign-off was edited after it was posted, so it doesn't count and earlier ones don't either; post a new sign-off for ${headSha} (${s.url})`);
    else if (s) add(name, false, `changes requested for ${headSha.slice(0, 7)} (${s.url})`);
    else if (stale.some((x) => x.role === role)) add(name, false, `only for an older commit; sign off again on ${headSha}`);
    else add(name, false, `no "Sign-off: ${role}: approved" comment with "Head: ${headSha}"`);
  }

  const notes = [];
  for (const m of malformed) notes.push(`A comment that looks like a sign-off was ignored: ${m.error} (${m.url})`);
  for (const e of edited) notes.push(`An edited sign-off was ignored; post a new sign-off instead of editing one (${e.url})`);
  for (const r of refused) notes.push(`A sign-off from the bot ${safeName(r.login)} was ignored: ${r.why}; a session agent signs off (${r.url})`);
  if (kinds.unclassified.length) {
    notes.push(`No path rule covers ${kinds.unclassified.map(safeName).join(", ")}, so it needs both UI QA and Backend QA. If that's wrong, add a rule in .github/scripts/process-gate.mjs.`);
  }
  if (kinds.gate) notes.push("This pull request changes the process gate itself. The gate that ran is the one on the base branch; the Reviewer must check the gate change on its own merits.");

  const labels = { add: [], remove: [] };
  (kinds.ui ? labels.add : labels.remove).push("needs-ui-qa");
  (kinds.backend ? labels.add : labels.remove).push("needs-backend-qa");

  return { ok: checks.every((c) => c.ok), checks, notes, labels, kinds };
}

/**
 * A file name as the summary prints it: in backticks, with control characters (newlines included),
 * `%`, `:` and backticks percent-encoded, so a crafted name can't start a workflow command
 * (`::set-output` and friends) or break out of its code span. Ordinary paths print unchanged.
 */
export const safeName = (file) =>
  "`" + String(file).replace(/[%:`\u0000-\u001f\u007f\u2028\u2029]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")) + "`";

/** A workflow command property or message, escaped so `:` `,` and newlines don't cut it short. */
const escapeData = (s) => String(s).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const escapeProperty = (s) => escapeData(s).replace(/:/g, "%3A").replace(/,/g, "%2C");

/** One `::error` annotation for a failed check. */
export const annotation = (title, message) => `::error title=${escapeProperty(title)}::${escapeData(message)}`;

/** The HTTP status in a failed `gh api` call's error text ("gh: Not Found (HTTP 404)"), or 0 when it gives none. */
export function statusFromGhError(stderr) {
  const m = String(stderr ?? "").match(/\(HTTP (\d{3})\)/);
  return m ? Number(m[1]) : 0;
}

/** True when a comment's text is a sign-off, well formed or not (the same test the gate uses). */
export const isSignoffComment = (text) => parseSignoff(text) !== null;

/**
 * The gate run to re-run for a pull request: the newest pull_request_target run that names it,
 * or, when GitHub leaves `pull_requests` empty, the newest one on its head commit.
 */
export function pickRun(runs, prNumber, headSha) {
  const mine = runs.filter((r) => (r.pull_requests ?? []).some((p) => p.number === prNumber) || r.head_sha === headSha);
  return mine.sort((a, b) => b.run_number - a.run_number)[0];
}

/** The job summary, in Markdown. */
export function summary(result, headSha) {
  const lines = [
    `## Process gate: ${result.ok ? "passed" : "not met"}`,
    "",
    `Head commit \`${headSha}\`. Rules: docs/process/workflow.md. Sign-off format: docs/process/roles.md.`,
    "",
    "| Check | Result | Detail |",
    "|---|---|---|",
    ...result.checks.map((c) => `| ${c.name} | ${c.ok ? "pass" : "**FAIL**"} | ${c.detail.replace(/\|/g, "\\|")} |`),
  ];
  if (result.notes.length) lines.push("", ...result.notes.map((n) => `- ${n}`));
  return lines.join("\n") + "\n";
}

// ---------------------------------------------------------------------------
// GitHub I/O below; not unit-tested.

const env = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const request = (path, { method = "GET", body } = {}) =>
  fetch(`https://api.github.com/repos/${env("REPO")}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${env("GH_TOKEN")}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

async function gh(path, { method = "GET", body, allow404 = false } = {}) {
  const res = await request(path, { method, body });
  if (allow404 && res.status === 404) return null;
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

async function all(path) {
  const out = [];
  for (let page = 1; page <= 30; page++) {
    const sep = path.includes("?") ? "&" : "?";
    const batch = await gh(`${path}${sep}per_page=100&page=${page}`);
    out.push(...batch);
    if (batch.length < 100) break;
  }
  return out;
}

/**
 * Reads one pull request and runs the gate on it. `api` has json(path) and list(path) for reads,
 * and status(path), which never throws: a 403 or an outage becomes a failed check that says so.
 */
async function gateFor(api, repo, number) {
  const pr = await api.json(`/pulls/${number}`);
  const headSha = pr.head.sha;
  const [files, comments] = await Promise.all([api.list(`/pulls/${pr.number}/files`), api.list(`/issues/${pr.number}/comments`)]);
  const issues = {};
  for (const n of findIssueRefs(parseSections(pr.body).get("Ticket"), repo).slice(0, 10)) {
    issues[n] = issueFromResponse(await api.status(`/issues/${n}`));
  }
  const result = evaluate({ body: pr.body, files: files.map((f) => f.filename), comments, headSha, repo, issues, changedFiles: pr.changed_files ?? files.length, base: pr.base?.ref });
  return { pr, headSha, result };
}

const actionsApi = {
  json: (path) => gh(path),
  list: (path) => all(path),
  status: (path) =>
    request(path).then(
      async (res) => ({ status: res.status, data: res.ok ? await res.json().catch(() => null) : null }),
      () => ({ status: 0, data: null }),
    ),
};

/** The same reads through the `gh` command line, signed in as whoever runs it (the local check). */
const ghCliApi = (repo) => {
  const call = (path) =>
    new Promise((resolve, reject) =>
      execFile("gh", ["api", `repos/${repo}${path}`], { maxBuffer: 64 << 20 }, (err, stdout, stderr) =>
        err ? reject(Object.assign(err, { stderr })) : resolve(JSON.parse(stdout)),
      ),
    );
  return {
    json: call,
    async list(path) {
      const out = [];
      for (let page = 1; page <= 30; page++) {
        const batch = await call(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`);
        out.push(...batch);
        if (batch.length < 100) break;
      }
      return out;
    },
    status: (path) => call(path).then((data) => ({ status: 200, data }), (err) => ({ status: statusFromGhError(err.stderr), data: null })),
  };
};

async function local(number) {
  if (!/^\d{1,6}$/.test(number ?? "")) throw new Error("usage: node process-gate.mjs local <PR number>");
  const repo = process.env.REPO || "sxnmit/runout";
  const { headSha, result } = await gateFor(ghCliApi(repo), repo, number);
  console.log(summary(result, headSha));
  console.log(`Process gate (local) for #${number}: ${result.ok ? "passed" : "NOT MET"} on ${headSha}`);
  if (!result.ok) process.exitCode = 1;
}

async function check() {
  const repo = env("REPO");
  const { pr, headSha, result } = await gateFor(actionsApi, repo, env("PR"));

  const have = new Set(pr.labels.map((l) => l.name));
  const toAdd = result.labels.add.filter((l) => !have.has(l));
  if (toAdd.length) await gh(`/issues/${pr.number}/labels`, { method: "POST", body: { labels: toAdd } });
  for (const l of result.labels.remove.filter((l) => have.has(l))) {
    await gh(`/issues/${pr.number}/labels/${encodeURIComponent(l)}`, { method: "DELETE", allow404: true });
  }

  const text = summary(result, headSha);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  // The log copy holds text from the pull request (file names), so the runner reads it with
  // workflow commands switched off; file names are escaped too (safeName).
  const token = `gate-${randomUUID()}`;
  console.log(`::stop-commands::${token}\n${text}\n::${token}::`);
  for (const c of result.checks.filter((c) => !c.ok)) console.log(annotation(c.name, c.detail));
  if (!result.ok) process.exitCode = 1;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function rerun() {
  // The workflow's trigger is loose (any comment mentioning a sign-off); the parser decides.
  if (!isSignoffComment(process.env.COMMENT_BODY) && !isSignoffComment(process.env.COMMENT_BODY_BEFORE)) {
    return console.log("The comment is not a sign-off; nothing to re-run.");
  }
  const pr = await gh(`/pulls/${env("PR")}`);
  if (pr.state !== "open") return console.log(`#${pr.number} is ${pr.state}; nothing to re-run.`);
  // The gate runs on pull_request_target, so its runs belong to the base branch; find this pull request's.
  const find = async () => {
    const runs = await gh(`/actions/workflows/process-gate.yml/runs?event=pull_request_target&per_page=100`, { allow404: true });
    return pickRun(runs?.workflow_runs ?? [], pr.number, pr.head.sha);
  };
  let run = await find();
  if (!run) return console.log(`No process gate run for #${pr.number} yet; it will read the sign-off when it runs.`);
  // A run still going may have read the comments before this one arrived, so wait for it, then run it again.
  for (let i = 0; i < 18 && run.status !== "completed"; i++) {
    await sleep(10_000);
    run = await find();
  }
  if (run.status !== "completed") throw new Error(`Run ${run.html_url} is still ${run.status} after 3 minutes; re-run it by hand.`);
  await gh(`/actions/runs/${run.id}/rerun`, { method: "POST" });
  console.log(`Re-running ${run.html_url} for ${pr.head.sha}.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const command = process.argv[2];
  if (command === "check") await check();
  else if (command === "rerun") await rerun();
  else if (command === "local") await local(process.argv[3]);
  else throw new Error(`unknown command ${command}`);
}
