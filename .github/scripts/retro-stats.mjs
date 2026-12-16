// Numbers for the weekly agent retro (.github/workflows/agent-retro.yml).
//
// For the last 7 days it counts, per role: sign-offs given, how many asked for changes, how
// many came from the automated roles (claude[bot]) and how many from sessions; defects filed
// and which role should have caught each one (a `missed-by:<role>` label on the defect);
// `Lesson (<role>): ...` lines proposed in comments; and a sample of approvals to grade.
// It writes retro-stats.json and retro-stats.md for the retro agent to read.
//
//   node .github/scripts/retro-stats.mjs <out-dir>     (needs GH_TOKEN and REPO)
//   node --test .github/scripts/*.test.mjs             (the pure functions below)

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { ROLES, parseSignoff } from "./process-gate.mjs";

export const BOT = "claude[bot]";
export const LESSON_ROLES = ["PM", "Engineer", "Reviewer", "Backend QA", "UI QA", "Coordinator"];
const slug = (role) => role.toLowerCase().replace(/\s+/g, "-");
export const MISSED_BY = Object.fromEntries(LESSON_ROLES.map((r) => [`missed-by:${slug(r)}`, r]));

/** Every `Lesson (<role>): text` line in a comment, with a known role. */
export function parseLessons(text) {
  const out = [];
  for (const line of (text ?? "").replace(/\r\n?/g, "\n").split("\n")) {
    const m = line.trim().match(/^lesson\s*\(\s*([^)]+?)\s*\)\s*:\s*(.+)$/i);
    if (!m) continue;
    const role = LESSON_ROLES.find((r) => r.toLowerCase() === m[1].replace(/\s+/g, " ").toLowerCase());
    if (role && m[2].trim()) out.push({ role, text: m[2].trim() });
  }
  return out;
}

const inWindow = (iso, since) => Boolean(iso) && iso >= since;

/**
 * The week's numbers.
 * @param {object} input
 * @param {string} input.since ISO time the window starts.
 * @param {Array<{number:number,title:string,merged_at?:string|null}>} input.pulls Pull requests into dev updated in the window.
 * @param {Record<number, Array<{body:string,created_at:string,updated_at?:string,html_url:string,user?:{login:string}}>>} input.comments Comments per pull request.
 * @param {Array<{number:number,title:string,created_at:string,html_url:string,labels:Array<{name:string}>}>} input.defects Issues labelled defect.
 * @param {number} [input.sampleSize] Approvals to sample for grading.
 */
export function weekStats({ since, pulls, comments, defects, sampleSize = 5 }) {
  const roles = Object.fromEntries(ROLES.map((r) => [r, { signoffs: 0, changesRequested: 0, automated: 0, session: 0, edited: 0 }]));
  const lessons = [];
  const approvals = [];
  for (const pr of pulls) {
    for (const c of comments[pr.number] ?? []) {
      if (!inWindow(c.created_at, since)) continue;
      for (const l of parseLessons(c.body)) lessons.push({ ...l, pr: pr.number, url: c.html_url });
      // Counted as sign-offs whatever the gate asks of an approval now: QA approvals before decision 0013 have no Local run line.
      const s = parseSignoff(c.body, { localRun: false });
      if (!s || s.error) continue;
      const r = roles[s.role];
      r.signoffs++;
      if (s.verdict === "changes requested") r.changesRequested++;
      if (c.user?.login === BOT) r.automated++;
      else r.session++;
      if (c.updated_at && c.updated_at !== c.created_at) r.edited++;
      if (s.verdict === "approved") approvals.push({ role: s.role, pr: pr.number, head: s.head, url: c.html_url, by: c.user?.login === BOT ? "automated" : "session" });
    }
  }

  const escaped = [];
  for (const d of defects) {
    if (!inWindow(d.created_at, since)) continue;
    const names = d.labels.map((l) => l.name);
    const missedBy = names.map((n) => MISSED_BY[n]).filter(Boolean);
    escaped.push({ number: d.number, title: d.title, url: d.html_url, missedBy, severity: names.find((n) => n.startsWith("severity:"))?.slice(9) ?? "unset" });
  }
  const missed = Object.fromEntries(LESSON_ROLES.map((r) => [r, escaped.filter((e) => e.missedBy.includes(r)).length]));

  return {
    since,
    merged: pulls.filter((p) => inWindow(p.merged_at, since)).length,
    roles,
    defects: escaped,
    missed,
    unattributed: escaped.filter((e) => e.missedBy.length === 0).length,
    lessons,
    sample: sample(approvals, sampleSize),
  };
}

/** Up to n approvals, taking roles in turn so each role is graded, newest pull request first. */
export function sample(approvals, n) {
  const byRole = new Map();
  for (const a of [...approvals].sort((x, y) => y.pr - x.pr)) {
    if (!byRole.has(a.role)) byRole.set(a.role, []);
    byRole.get(a.role).push(a);
  }
  const out = [];
  while (out.length < n && [...byRole.values()].some((q) => q.length)) {
    for (const q of byRole.values()) if (q.length && out.length < n) out.push(q.shift());
  }
  return out;
}

/** The numbers as a short Markdown report. */
export function report(stats) {
  const lines = [
    `# Agent retro numbers since ${stats.since.slice(0, 10)}`,
    "",
    `${stats.merged} pull requests merged into dev. ${stats.defects.length} defects filed, ${stats.unattributed} with no \`missed-by\` label.`,
    "",
    "| Role | Sign-offs | Changes requested | Automated | Session | Edited | Defects it missed |",
    "|---|---|---|---|---|---|---|",
    ...Object.entries(stats.roles).map(([r, s]) => `| ${r} | ${s.signoffs} | ${s.changesRequested} | ${s.automated} | ${s.session} | ${s.edited} | ${stats.missed[r] ?? 0} |`),
    ...["PM", "Engineer", "Coordinator"].map((r) => `| ${r} | | | | | | ${stats.missed[r] ?? 0} |`),
    "",
    "## Defects",
    "",
    ...(stats.defects.length ? stats.defects.map((d) => `- #${d.number} (${d.severity}) missed by ${d.missedBy.join(", ") || "not labelled"}`) : ["None."]),
    "",
    "## Lessons proposed",
    "",
    ...(stats.lessons.length ? stats.lessons.map((l) => `- ${l.role}, #${l.pr}: ${l.text}`) : ["None."]),
    "",
    "## Approvals to grade",
    "",
    ...(stats.sample.length ? stats.sample.map((a) => `- ${a.role} (${a.by}) on #${a.pr} at ${a.head.slice(0, 7)}: ${a.url}`) : ["None."]),
  ];
  return lines.join("\n") + "\n";
}

// ---------------------------------------------------------------------------
// GitHub I/O below; not unit-tested.

const env = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

async function gh(path) {
  const res = await fetch(`https://api.github.com/repos/${env("REPO")}${path}`, {
    headers: { authorization: `Bearer ${env("GH_TOKEN")}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
  });
  if (!res.ok) throw new Error(`GET ${path}: ${res.status} ${await res.text()}`);
  return res.json();
}

async function all(path, keep = () => true, stop = () => false) {
  const out = [];
  for (let page = 1; page <= 30; page++) {
    const sep = path.includes("?") ? "&" : "?";
    const batch = await gh(`${path}${sep}per_page=100&page=${page}`);
    out.push(...batch.filter(keep));
    if (batch.length < 100 || batch.some(stop)) break;
  }
  return out;
}

async function main(outDir) {
  const since = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
  const pulls = await all("/pulls?state=all&base=dev&sort=updated&direction=desc", (p) => p.updated_at >= since, (p) => p.updated_at < since);
  const comments = {};
  for (const pr of pulls) comments[pr.number] = await all(`/issues/${pr.number}/comments?since=${since}`);
  const defects = await all(`/issues?state=all&labels=defect&since=${since}`, (i) => !i.pull_request);
  const stats = weekStats({ since, pulls, comments, defects });
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "retro-stats.json"), JSON.stringify(stats, null, 2));
  writeFileSync(join(outDir, "retro-stats.md"), report(stats));
  console.log(report(stats));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main(process.argv[2] ?? "retro");
