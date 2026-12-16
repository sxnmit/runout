import { appendFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

// Builds the QA walk-through's report from what qa.spec.ts saved: report.md (also added to
// the GitHub job summary when run in Actions) and index.html with every picture, in the
// same folder as the pictures. Run with `npm run qa:report` in apps/events, after `npm run qa`,
// whether or not the walk-through passed. Reads only the results folder; sends nothing.

export type Device = "phone" | "desktop" | "tv";
export type AxeFinding = { id: string; impact: string; help: string; nodes: number; targets: string[] };
export type Step = { n: number; title: string; who: string; path: string; file: string; consoleErrors: string[]; axe: AxeFinding[] };
export type JourneyResult = {
  journey: string;
  title: string;
  device: Device;
  size: string;
  status: string;
  error: string | null;
  steps: Step[];
  pageErrors: string[];
  standInErrors: number;
  notes: string[];
  ms: number;
};

const IMPACTS = ["critical", "serious", "moderate", "minor", "unknown"];
const ORDER = ["director-runs-event", "player-signup", "live-view", "board-signup-qr", "board"];
const DEVICES: Device[] = ["phone", "desktop", "tv"];

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** Text from the page or a test, made safe for a markdown table cell or line. */
const cell = (s: string) => s.replace(/\s+/g, " ").replace(/\|/g, "\\|").replace(/[<>]/g, "").trim();

async function readResults(dir: string): Promise<JourneyResult[]> {
  let files: string[];
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }
  const results = await Promise.all(files.map(async (f) => JSON.parse(await readFile(path.join(dir, f), "utf8")) as JourneyResult));
  const rank = (r: JourneyResult) => [ORDER.indexOf(r.journey) === -1 ? 99 : ORDER.indexOf(r.journey), DEVICES.indexOf(r.device)];
  return results.sort((a, b) => {
    const [ja, da] = rank(a);
    const [jb, db] = rank(b);
    return ja - jb || da - db;
  });
}

/** Each accessibility rule broken anywhere, with its impact and the steps it was found on. */
function axeSummary(results: JourneyResult[]) {
  const rules = new Map<string, { impact: string; help: string; steps: string[] }>();
  for (const r of results) {
    for (const s of r.steps) {
      for (const f of s.axe) {
        const rule = rules.get(f.id) ?? { impact: f.impact, help: f.help, steps: [] };
        rule.steps.push(`${r.journey} ${r.device} #${s.n}`);
        rules.set(f.id, rule);
      }
    }
  }
  return [...rules].sort(([, a], [, b]) => IMPACTS.indexOf(a.impact) - IMPACTS.indexOf(b.impact));
}

const consoleCount = (r: JourneyResult) => r.steps.reduce((n, s) => n + s.consoleErrors.length, 0);
const axeCount = (r: JourneyResult) => r.steps.reduce((n, s) => n + s.axe.length, 0);
const verdict = (r: JourneyResult) => (r.status === "passed" ? "passed" : `**${r.status}**`);

export function markdown(results: JourneyResult[], meta: { commit: string; run: string; folder: string }): string {
  const lines: string[] = ["# QA walk-through", ""];
  lines.push(
    `Production build (\`next build\` + \`next start\`) on the stand-in database, made-up data only.${meta.commit ? ` Commit \`${meta.commit}\`.` : ""}${
      meta.run ? ` [Run](${meta.run}); the pictures are in its \`qa-walkthrough\` artifact` : ""
    }${meta.folder ? ` and on the screenshots branch: [${meta.folder.split("/tree/screenshots/")[1]}](${meta.folder}).` : meta.run ? "." : ""}`,
    "",
  );
  if (results.length === 0) {
    lines.push("No results were saved: the walk-through did not get as far as its first journey. See the run's log.");
    return lines.join("\n") + "\n";
  }
  lines.push("| Journey | Size | Result | Steps | Page errors | Console errors | Accessibility findings |", "|---|---|---|---|---|---|---|");
  for (const r of results) {
    lines.push(`| ${r.title} | ${r.device} ${r.size} | ${verdict(r)} | ${r.steps.length} | ${r.pageErrors.length} | ${consoleCount(r)} | ${axeCount(r)} |`);
  }
  const rules = axeSummary(results);
  lines.push("", "## Accessibility (axe, WCAG 2.1 A and AA)", "");
  if (rules.length === 0) lines.push("No findings.");
  else {
    lines.push("Reported for UI QA to judge; they don't fail the run.", "", "| Rule | Impact | What it checks | Steps |", "|---|---|---|---|");
    for (const [id, rule] of rules) {
      const steps = rule.steps.length > 6 ? `${rule.steps.slice(0, 6).join(", ")} and ${rule.steps.length - 6} more` : rule.steps.join(", ");
      lines.push(`| \`${id}\` | ${rule.impact} | ${cell(rule.help)} | ${steps} |`);
    }
  }
  for (const r of results) {
    lines.push("", `## ${r.title}, ${r.device} (${r.size}): ${r.status}, ${Math.round(r.ms / 1000)}s`, "");
    if (r.error) lines.push("```", r.error.replace(/```/g, "'''"), "```", "");
    for (const note of r.notes) lines.push(`> ${cell(note)}`, "");
    for (const s of r.steps) {
      const extra = [
        s.axe.length ? `axe: ${s.axe.map((f) => `\`${f.id}\` (${f.impact}, ${f.nodes})`).join(", ")}` : "",
        s.consoleErrors.length ? `console: ${s.consoleErrors.map(cell).join(" / ")}` : "",
      ].filter(Boolean);
      lines.push(`${s.n}. ${cell(s.title)} (${s.who}, \`${s.path}\`): \`shots/${s.file}\`${extra.length ? `. ${extra.join(". ")}` : ""}`);
    }
    if (r.pageErrors.length) lines.push("", `Uncaught errors in the page: ${r.pageErrors.map(cell).join(" / ")}`);
    if (r.standInErrors) lines.push("", `${r.standInErrors} console errors came from the stand-in database address and are left out above.`);
  }
  return lines.join("\n") + "\n";
}

export function html(results: JourneyResult[], meta: { commit: string; run: string; folder: string }): string {
  const out: string[] = [
    "<!doctype html><html lang=en><meta charset=utf-8><title>QA walk-through</title>",
    "<style>body{font:15px/1.5 system-ui,sans-serif;margin:2rem;max-width:1600px}figure{display:inline-block;vertical-align:top;margin:0 1rem 1.5rem 0;max-width:460px}" +
      "img{max-width:100%;border:1px solid #ccc}figcaption{font-size:13px}.bad{color:#b00020;font-weight:600}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:.25rem .5rem;text-align:left}</style>",
    "<h1>QA walk-through</h1>",
    `<p>Production build on the stand-in database, made-up data only.${meta.commit ? ` Commit <code>${escapeHtml(meta.commit)}</code>.` : ""}</p>`,
  ];
  if (results.length === 0) out.push("<p class=bad>No results were saved. See the run's log.</p>");
  else {
    out.push("<table><tr><th>Journey<th>Size<th>Result<th>Steps<th>Page errors<th>Console errors<th>Accessibility findings</tr>");
    for (const r of results) {
      out.push(
        `<tr><td>${escapeHtml(r.title)}<td>${r.device} ${r.size}<td${r.status === "passed" ? "" : " class=bad"}>${escapeHtml(r.status)}<td>${r.steps.length}<td>${r.pageErrors.length}<td>${consoleCount(r)}<td>${axeCount(r)}</tr>`,
      );
    }
    out.push("</table>");
  }
  for (const r of results) {
    out.push(`<h2>${escapeHtml(r.title)}, ${r.device} (${r.size}): <span${r.status === "passed" ? "" : " class=bad"}>${escapeHtml(r.status)}</span></h2>`);
    if (r.error) out.push(`<pre class=bad>${escapeHtml(r.error)}</pre>`);
    for (const note of r.notes) out.push(`<p><em>${escapeHtml(note)}</em></p>`);
    for (const s of r.steps) {
      const findings = [
        ...s.axe.map((f) => `axe <code>${escapeHtml(f.id)}</code> (${escapeHtml(f.impact)}, ${f.nodes}): ${escapeHtml(f.help)}`),
        ...s.consoleErrors.map((e) => `console: ${escapeHtml(e)}`),
      ];
      out.push(
        `<figure><a href="shots/${encodeURIComponent(s.file)}"><img loading=lazy src="shots/${encodeURIComponent(s.file)}" alt="${escapeHtml(s.title)}"></a>` +
          `<figcaption>${s.n}. ${escapeHtml(s.title)} (${escapeHtml(s.who)}, <code>${escapeHtml(s.path)}</code>)` +
          `${findings.length ? `<br><span class=bad>${findings.join("<br>")}</span>` : ""}</figcaption></figure>`,
      );
    }
  }
  return out.join("\n") + "\n";
}

async function main() {
  const dir = path.resolve(process.env.QA_DIR ?? "qa-report");
  const results = await readResults(path.join(dir, "results"));
  const run = process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : "";
  const pr = process.env.QA_PR ?? "";
  const commit = process.env.QA_COMMIT ?? "";
  const folder =
    pr && commit && process.env.GITHUB_REPOSITORY
      ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/tree/screenshots/pr-${pr}/qa/${commit.slice(0, 7)}`
      : "";
  const meta = { commit, run, folder };
  const md = markdown(results, meta);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "report.md"), md);
  await writeFile(path.join(dir, "index.html"), html(results, meta));
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, md);
  console.log(`QA report: ${results.length} walks, ${path.join(dir, "report.md")} and index.html.`);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
