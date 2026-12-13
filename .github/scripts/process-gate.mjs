// The process gate: a pull request into dev may merge only when its description is
// filled in and the right roles have signed off on its current head commit.
// The rules are in docs/process/workflow.md; this file is the machine half of them.
// Run by .github/workflows/process-gate.yml and process-gate-comment.yml; no packages, only Node.
//
//   node process-gate.mjs check   reads the pull request, its files and comments, syncs the
//                                 needs-ui-qa / needs-backend-qa labels, writes the job summary
//                                 and exits 1 when the gate is not met
//   node process-gate.mjs rerun   after a sign-off comment, re-runs the latest gate run for the
//                                 pull request's head commit, so its check turns green or red
//
// Environment: GH_TOKEN, REPO (owner/name), PR (number), GITHUB_STEP_SUMMARY (optional).
// Everything above main() is pure and tested in process-gate.test.mjs.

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
  "Sign-offs",
];

/** Sections that must exist but whose text is not checked (the sign-offs live in comments). */
const PRESENCE_ONLY = new Set(["Sign-offs"]);

export const ROLES = ["Reviewer", "UI QA", "Backend QA"];

/** Only people with a stake in the repository can sign off; anyone else's comment is ignored. */
const TRUSTED = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

/** Paths a player, captain, director or venue staff member sees or touches. */
const UI_PATHS = [
  /^apps\/[^/]+\/app\//,
  /^apps\/[^/]+\/components\//,
  /^apps\/[^/]+\/lib\//,
  /^apps\/[^/]+\/public\//,
  /^apps\/mobile\/App\.tsx$/,
  /^packages\/ui\//,
  /\.css$/,
];

/** Paths that store, check or serve data. */
const BACKEND_PATHS = [
  /^packages\/(db|api|mcp|domain)\//,
  /(^|\/)migrations\//,
  /^apps\/[^/]+\/app\/(.+\/)?route\.[jt]sx?$/,
  /^apps\/[^/]+\/app\/api\//,
  /^apps\/[^/]+\/(middleware|proxy|instrumentation(-client)?)\.[jt]s$/,
  /^apps\/[^/]+\/sentry\.[a-z.]+\.ts$/,
];

/** A route handler draws nothing, so it needs Backend QA only. */
const NOT_UI = [/^apps\/[^/]+\/app\/(.+\/)?route\.[jt]sx?$/, /^apps\/[^/]+\/app\/api\//];

/** Tests and screenshot specs change no behaviour by themselves. */
const TEST_ONLY = [/(^|\/)(tests?|e2e|__tests__)\//, /\.(test|spec)\.[cm]?[jt]sx?$/];

/** Files that make up the gate itself; a change to them is called out for the Reviewer. */
const GATE_FILES = [/^\.github\/workflows\/process-gate/, /^\.github\/scripts\/process-gate/, /^\.github\/pull_request_template\.md$/];

const matches = (patterns, file) => patterns.some((p) => p.test(file));

/** Which sign-offs the changed files call for. */
export function classify(files) {
  const behaviour = files.filter((f) => !matches(TEST_ONLY, f));
  return {
    ui: behaviour.some((f) => matches(UI_PATHS, f) && !matches(NOT_UI, f)),
    backend: behaviour.some((f) => matches(BACKEND_PATHS, f)),
    // "Process" may stand in for an issue only when no product code or dependency changes.
    product: files.some((f) => /^(apps|packages)\//.test(f) || f === "package-lock.json"),
    gate: files.some((f) => matches(GATE_FILES, f)),
  };
}

/** The text under each `## Heading`, keyed by heading. Headings inside code fences don't count. */
export function parseSections(body) {
  const sections = new Map();
  let current = null;
  let fence = false;
  for (const line of (body ?? "").replace(/\r\n?/g, "\n").split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const heading = !fence && line.match(/^##\s+(.+?)\s*#*\s*$/);
    if (heading) {
      current = heading[1].trim();
      if (!sections.has(current)) sections.set(current, []);
      continue;
    }
    if (current) sections.get(current).push(line);
  }
  return new Map([...sections].map(([k, v]) => [k, v.join("\n")]));
}

const stripComments = (text) => text.replace(/<!--[\s\S]*?-->/g, "");

/** True when a section still holds only the template's guidance or a stand-in like TODO. */
export function isPlaceholder(text) {
  const left = stripComments(text ?? "").trim();
  if (!left) return true;
  return /^(todo|tbd|tbc|wip|tk|n\/?a|-+|\.{2,}|_+|\?+|xxx+|fill (this )?in\b.*)$/i.test(left);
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
  const first = lines[start].match(/^sign-?off\s*:\s*(.+?)\s*:\s*(approved|changes requested)\s*\.?$/i);
  if (!first) return { error: `the first line must be "Sign-off: <role>: approved" or "Sign-off: <role>: changes requested", got "${lines[start]}"` };
  const role = ROLES.find((r) => r.toLowerCase() === first[1].replace(/\s+/g, " ").toLowerCase());
  if (!role) return { error: `unknown role "${first[1]}"; use one of ${ROLES.join(", ")}` };
  const head = (lines[start + 1] ?? "").match(/^head\s*:\s*`?([0-9a-f]{40})`?$/i);
  if (!head) return { error: `the second line must be "Head: <full 40-character commit sha>"` };
  const body = lines.slice(start + 2).join("\n").trim();
  if (!body) return { error: "a sign-off needs at least one line after Head saying what was checked" };
  return { role, verdict: first[2].toLowerCase(), head: head[1].toLowerCase(), body };
}

/**
 * The verdict that counts for each role on this head commit: the latest trusted sign-off
 * naming that commit. Sign-offs for older commits, and malformed ones, are listed apart.
 */
export function currentSignoffs(comments, headSha) {
  const head = headSha.toLowerCase();
  const latest = {};
  const stale = [];
  const malformed = [];
  const ordered = [...comments].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || a.id - b.id);
  for (const c of ordered) {
    const s = parseSignoff(c.body);
    if (!s) continue;
    if (!TRUSTED.has(c.author_association)) continue;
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
  return { latest, stale, malformed };
}

/**
 * The whole gate. `issues` maps each issue number the Ticket section names to
 * { exists, pullRequest } as read from GitHub.
 */
export function evaluate({ body, files, comments, headSha, repo, issues = {} }) {
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok, detail });
  const sections = parseSections(body);
  const kinds = classify(files);

  for (const name of REQUIRED_SECTIONS) {
    if (!sections.has(name)) add(`Section "${name}"`, false, `missing; add a "## ${name}" heading (see .github/pull_request_template.md)`);
    else if (!PRESENCE_ONLY.has(name) && isPlaceholder(sections.get(name))) add(`Section "${name}"`, false, "still the template's placeholder; fill it in");
    else add(`Section "${name}"`, true, "filled in");
  }

  const ticket = sections.get("Ticket");
  if (ticket !== undefined && !isPlaceholder(ticket)) {
    const refs = findIssueRefs(ticket, repo);
    const real = refs.filter((n) => issues[n]?.exists && !issues[n]?.pullRequest);
    if (real.length) add("Ticket links an issue", true, real.map((n) => `#${n}`).join(", "));
    else if (saysProcess(ticket) && !kinds.product) add("Ticket links an issue", true, "Process work: no product code or dependency changes");
    else if (saysProcess(ticket)) add("Ticket links an issue", false, '"Process" is only for changes outside apps/, packages/ and package-lock.json; this pull request changes product code, so it needs an issue');
    else if (refs.length) add("Ticket links an issue", false, `${refs.map((n) => `#${n}`).join(", ")} is not an open or closed issue in ${repo} (a pull request does not count)`);
    else add("Ticket links an issue", false, `name the issue as #N or https://github.com/${repo}/issues/N`);
  }

  const { latest, stale, malformed } = currentSignoffs(comments, headSha);
  const needed = ["Reviewer", ...(kinds.ui ? ["UI QA"] : []), ...(kinds.backend ? ["Backend QA"] : [])];
  const why = { Reviewer: "every pull request", "UI QA": "user-facing files changed", "Backend QA": "data, API, MCP or rules files changed" };
  for (const role of needed) {
    const s = latest[role];
    const name = `Sign-off: ${role} (${why[role]})`;
    if (s?.verdict === "approved") add(name, true, `approved for ${headSha.slice(0, 7)} (${s.url})`);
    else if (s) add(name, false, `changes requested for ${headSha.slice(0, 7)} (${s.url})`);
    else if (stale.some((x) => x.role === role)) add(name, false, `only for an older commit; sign off again on ${headSha}`);
    else add(name, false, `no "Sign-off: ${role}: approved" comment with "Head: ${headSha}"`);
  }

  const notes = [];
  for (const m of malformed) notes.push(`A comment that looks like a sign-off was ignored: ${m.error} (${m.url})`);
  if (kinds.gate) notes.push("This pull request changes the process gate itself. The gate that ran is the one on the base branch; the Reviewer must check the gate change on its own merits.");

  const labels = { add: [], remove: [] };
  (kinds.ui ? labels.add : labels.remove).push("needs-ui-qa");
  (kinds.backend ? labels.add : labels.remove).push("needs-backend-qa");

  return { ok: checks.every((c) => c.ok), checks, notes, labels, kinds };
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

async function gh(path, { method = "GET", body, allow404 = false } = {}) {
  const res = await fetch(`https://api.github.com/repos/${env("REPO")}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${env("GH_TOKEN")}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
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

async function check() {
  const pr = await gh(`/pulls/${env("PR")}`);
  const headSha = pr.head.sha;
  const [files, comments] = await Promise.all([all(`/pulls/${pr.number}/files`), all(`/issues/${pr.number}/comments`)]);
  const repo = env("REPO");
  const issues = {};
  for (const n of findIssueRefs(parseSections(pr.body).get("Ticket"), repo).slice(0, 10)) {
    const issue = await gh(`/issues/${n}`, { allow404: true });
    issues[n] = { exists: Boolean(issue), pullRequest: Boolean(issue?.pull_request) };
  }
  const result = evaluate({ body: pr.body, files: files.map((f) => f.filename), comments, headSha, repo, issues });

  const have = new Set(pr.labels.map((l) => l.name));
  const toAdd = result.labels.add.filter((l) => !have.has(l));
  if (toAdd.length) await gh(`/issues/${pr.number}/labels`, { method: "POST", body: { labels: toAdd } });
  for (const l of result.labels.remove.filter((l) => have.has(l))) {
    await gh(`/issues/${pr.number}/labels/${encodeURIComponent(l)}`, { method: "DELETE", allow404: true });
  }

  const text = summary(result, headSha);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  console.log(text);
  for (const c of result.checks.filter((c) => !c.ok)) console.log(`::error title=${c.name}::${c.detail}`);
  if (!result.ok) process.exitCode = 1;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function rerun() {
  const pr = await gh(`/pulls/${env("PR")}`);
  if (pr.state !== "open") return console.log(`#${pr.number} is ${pr.state}; nothing to re-run.`);
  const find = async () => {
    const runs = await gh(`/actions/workflows/process-gate.yml/runs?event=pull_request&head_sha=${pr.head.sha}&per_page=20`, { allow404: true });
    return (runs?.workflow_runs ?? []).sort((a, b) => b.run_number - a.run_number)[0];
  };
  let run = await find();
  if (!run) return console.log(`No process gate run for ${pr.head.sha} yet; it will read the sign-off when it runs.`);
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
  else throw new Error(`unknown command ${command}`);
}
