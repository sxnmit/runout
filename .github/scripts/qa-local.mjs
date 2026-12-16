// QA's local run: the full gate on our own machine instead of GitHub Actions (decision 0013).
// It installs nothing. It needs `npm ci` done, Playwright's Chromium (`npx playwright install
// chromium` in apps/events) and a Postgres 16 bin folder for the race tests.
//
//   node .github/scripts/qa-local.mjs                    every step, results in qa-local/<commit>/
//   node .github/scripts/qa-local.mjs --publish --pr 251 then puts the pictures and the walk-through
//                                                        on the screenshots branch and in the PR
//   node .github/scripts/qa-local.mjs --only screens --publish-dev
//                                                        on dev's head: refreshes dev's pictures,
//                                                        the ones pull requests are compared with
//
// Options:
//   --out <dir>        where the summary, logs, pictures and walk-through go (default qa-local/<sha7>)
//   --only <steps>     comma-separated steps to run (see STEPS); --skip <steps> leaves some out
//   --publish --pr <n> publish to the screenshots branch (pr-<n>/<sha7>/, pr-<n>/qa/<sha7>/,
//                      pr-<n>/local/<sha7>/) and the PR description, as screenshots.yml and qa.yml do;
//                      refuses unless the tree is clean, every step passed and HEAD is the PR's head
//   --publish-dev      publish the screens to dev/ on the screenshots branch; HEAD must be origin/dev
//   --concurrency <n>  turbo tasks at once in the checks step (default 2: each PGlite test process takes
//                      up to 1 GB, and a shared machine kills processes when memory runs out)
//   --staging          require the staging smoke check (default: run it when .env.qa-local exists
//                      and staging answers; skip it otherwise)
//
// Steps, in order:
//   gate     node --test .github/scripts/*.test.mjs (the process gate's own tests and this file's)
//   checks   turbo lint, typecheck and test in every package (unit and PGlite database tests)
//   races    the race files (RACE_FILES) on a throwaway local Postgres 16 (RUNOUT_PG_BIN, or found)
//   events   builds apps/events against the stand-in database, starts it (Playwright's webServer)
//            and runs the e2e, screens and qa projects in one go, headless; then the qa report
//   venue    builds apps/venue and runs its e2e and screens projects
//   staging  builds apps/events against staging's public URL and publishable key (.env.qa-local,
//            git-ignored), starts it and checks /api/health and the home page in Chromium. Reads only.
//
// The specs run against the stand-in database, exactly as CI runs them, so a local pass means
// what a CI pass meant. The server path (RUNOUT_DATABASE_URL) is off here on purpose: the race
// tests cover it on local Postgres, and runout-dev's preview of dev covers it on staging.
//
// The summary (summary.md, results.json) ends with the line QA copies into its sign-off:
//   Local run: <40-char sha> gate 63/63, checks 21/21 tasks (1,204 tests), races 14/14, ...
//
// Everything above main() is pure and tested in qa-local.test.mjs.

import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, openSync, closeSync, readFileSync, readdirSync, rmSync, writeFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const STEPS = ["gate", "checks", "races", "events", "venue", "staging"];

/** The address and key the specs' builds use instead of a database (the apps' test:e2e, screens and qa scripts). */
export const STAND_IN = { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321", NEXT_PUBLIC_SUPABASE_ANON_KEY: "e2e-test-key" };

/** The race files, as CI's races job runs them. */
export const RACE_FILES = [
  "packages/db/tests/races.test.ts",
  "packages/db/tests/signup-codes-postgres.test.ts",
  "packages/api/tests/races.test.ts",
  "packages/api/tests/signup-races.test.ts",
  "packages/api/tests/signup-admin-races.test.ts",
  "packages/api/tests/signup-burst-races.test.ts",
  "packages/api/tests/lifecycle-races.test.ts",
  "packages/api/tests/venue-races.test.ts",
];

/** Staging only (Supabase project runout_local); the live project's ref is refused outright. */
export const STAGING_REF = "wqctskqgnrhqljthjxus";
export const LIVE_REF = "bjoxyyokiughtvhoiijn";

export function parseArgs(argv) {
  const opts = { out: null, only: null, skip: [], publish: false, publishDev: false, pr: null, staging: false, concurrency: "2" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === "--out") opts.out = value();
    else if (a === "--only") opts.only = value().split(",").map((s) => s.trim()).filter(Boolean);
    else if (a === "--skip") opts.skip = value().split(",").map((s) => s.trim()).filter(Boolean);
    else if (a === "--publish") opts.publish = true;
    else if (a === "--publish-dev") opts.publishDev = true;
    else if (a === "--pr") opts.pr = value();
    else if (a === "--staging") opts.staging = true;
    else if (a === "--concurrency") opts.concurrency = value();
    else throw new Error(`unknown option ${a}`);
  }
  for (const s of [...(opts.only ?? []), ...opts.skip]) if (!STEPS.includes(s)) throw new Error(`unknown step "${s}"; steps are ${STEPS.join(", ")}`);
  if (opts.pr !== null && !/^[1-9]\d*$/.test(opts.pr)) throw new Error(`--pr must be a pull request number, got "${opts.pr}"`);
  if (!/^[1-9]\d?$/.test(opts.concurrency)) throw new Error(`--concurrency must be a number from 1 to 99, got "${opts.concurrency}"`);
  if (opts.publish && opts.pr === null) throw new Error("--publish needs --pr <number>");
  if (opts.publish && opts.publishDev) throw new Error("use --publish or --publish-dev, not both");
  if (opts.staging && opts.skip.includes("staging")) throw new Error("--staging and --skip staging contradict each other");
  return opts;
}

/** The steps to run, in order. */
export function chooseSteps(opts) {
  const wanted = opts.only ?? STEPS;
  return STEPS.filter((s) => wanted.includes(s) && !opts.skip.includes(s));
}

/**
 * Pass, fail and skip counts from node --test output, TAP (`# pass 12`) or spec (`ℹ pass 12`),
 * summed over every run in the text (turbo prints one per package, prefixed with its name).
 */
export function nodeTestCounts(text) {
  const counts = { pass: 0, fail: 0, skipped: 0, cancelled: 0, todo: 0, runs: 0 };
  for (const m of text.matchAll(/(?:^|\s)(?:#|ℹ)\s+(tests|pass|fail|skipped|cancelled|todo)\s+(\d+)\s*$/gm)) {
    if (m[1] === "tests") counts.runs++;
    else counts[m[1]] += Number(m[2]);
  }
  return counts;
}

/** Turbo's closing line, `Tasks: 21 successful, 21 total`. */
export function turboTasks(text) {
  const m = [...text.matchAll(/Tasks:\s+(\d+) successful, (\d+) total/g)].pop();
  return m ? { ok: Number(m[1]), total: Number(m[2]) } : null;
}

/**
 * Per-project counts from Playwright's JSON report. A test that failed once and passed on its
 * retry is flaky: it passes, as in CI (one retry with CI set), but is counted apart.
 */
export function playwrightCounts(report) {
  const projects = {};
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests ?? []) {
        const p = (projects[t.projectName] ??= { passed: 0, failed: 0, flaky: 0, skipped: 0 });
        if (t.status === "expected") p.passed++;
        else if (t.status === "flaky") p.flaky++;
        else if (t.status === "skipped") p.skipped++;
        else p.failed++;
      }
    }
    for (const s of suite.suites ?? []) walk(s);
  };
  for (const s of report?.suites ?? []) walk(s);
  return projects;
}

const n = (x) => x.toLocaleString("en-CA");

/** One step's counts in a few words, as they appear in the Local run line. */
export function describeStep(r) {
  if (r.status === "skipped") return `${r.name} skipped${r.note ? ` (${r.note})` : ""}`;
  const bad = r.status === "failed" ? " FAILED" : "";
  if (r.name === "gate" || r.name === "races") {
    const c = r.counts ?? { pass: 0, fail: 0 };
    return `${r.name} ${c.pass}/${c.pass + c.fail}${c.skipped ? ` (${c.skipped} skipped)` : ""}${bad}`;
  }
  if (r.name === "checks") {
    const t = r.tasks ? `${r.tasks.ok}/${r.tasks.total} tasks` : "tasks ?";
    const c = r.counts;
    return `checks ${t} (${c ? `${n(c.pass)}/${n(c.pass + c.fail)} tests` : "tests ?"})${bad}`;
  }
  if (r.name === "events" || r.name === "venue") {
    const parts = Object.entries(r.projects ?? {}).map(([p, c]) => {
      const total = c.passed + c.failed + c.flaky;
      return `${r.name === "venue" ? "venue " : ""}${p} ${c.passed + c.flaky}/${total}${c.flaky ? ` (${c.flaky} flaky)` : ""}`;
    });
    return (parts.length ? parts.join(", ") : `${r.name} not run`) + bad;
  }
  if (r.name === "staging") return `staging smoke ${r.status === "passed" ? "ok" : "FAILED"}`;
  return `${r.name} ${r.status}`;
}

/** The line QA copies into a sign-off. A dirty tree is said in the line, so it can't pass for the commit. */
export function localRunLine({ sha, clean, results, seconds }) {
  const minutes = Math.round(seconds / 60);
  const words = results.map(describeStep).join(", ");
  return `Local run: ${sha}${clean ? "" : " (uncommitted changes, not this commit)"} ${words}; ${minutes} min`;
}

/** Refuses any staging values that aren't staging's: the URL must be the staging project, never live. */
export function checkStagingEnv(vars) {
  const url = vars.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const key = vars.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
  if (!url || !key) return "needs NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY";
  if (url.includes(LIVE_REF) || key.includes(LIVE_REF)) return "names the live project; only staging is allowed here";
  if (url.replace(/\/+$/, "") !== `https://${STAGING_REF}.supabase.co`) return `the URL must be https://${STAGING_REF}.supabase.co (staging)`;
  if (/service_role|sb_secret_/i.test(key)) return "looks like a secret key; use the publishable key";
  if (key.startsWith("eyJ")) {
    try {
      const claims = JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString("utf8"));
      if (claims.role !== "anon" || claims.ref !== STAGING_REF) return "a legacy key must be staging's anon key";
    } catch {
      return "the key is not readable";
    }
  }
  return null;
}

/** KEY=value lines; comments and blank lines skipped. */
export function parseEnvFile(text) {
  const vars = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !line.trimStart().startsWith("#")) vars[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return vars;
}

// ---------------------------------------------------------------------------------------------
// The run itself.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const LOCK = path.join(tmpdir(), "runout-qa-local.lock");

function git(...args) {
  const r = spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.trim()}`);
  return r.stdout.trim();
}

/** The environment every step gets: the server path off and no telemetry. */
function baseEnv(extra = {}) {
  const env = { ...process.env, TURBO_TELEMETRY_DISABLED: "1", NEXT_TELEMETRY_DISABLED: "1", DO_NOT_TRACK: "1", ...extra };
  for (const k of Object.keys(env)) if (k.startsWith("RUNOUT_DATABASE_URL")) delete env[k];
  delete env.NEXT_PUBLIC_SUPABASE_URL;
  delete env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  // No source map uploads from a local build.
  delete env.SENTRY_AUTH_TOKEN;
  return { ...env, ...extra };
}

/** Runs one command with its output in a log file. Resolves to { code, text }. */
function run(cmd, args, { cwd = ROOT, env = baseEnv(), log, timeoutMin = 30 }) {
  return new Promise((resolve) => {
    const fd = openSync(log, "a");
    writeFileSync(fd, `\n$ (${path.relative(ROOT, cwd) || "."}) ${cmd} ${args.join(" ")}\n`);
    const child = spawn(cmd, args, { cwd, env, stdio: ["ignore", fd, fd], detached: true });
    const timer = setTimeout(() => {
      writeFileSync(fd, `\n[qa-local] timed out after ${timeoutMin} min\n`);
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {}
    }, timeoutMin * 60_000);
    child.on("close", (code) => {
      clearTimeout(timer);
      closeSync(fd);
      resolve({ code: code ?? 1 });
    });
  });
}

const tail = (file, lines = 25) => readFileSync(file, "utf8").trimEnd().split("\n").slice(-lines).join("\n");

/** One run at a time on this machine: the apps' test servers use fixed ports (3210, 3220). */
async function takeLock() {
  const started = Date.now();
  for (;;) {
    try {
      writeFileSync(LOCK, String(process.pid), { flag: "wx" });
      return () => {
        try {
          if (readFileSync(LOCK, "utf8") === String(process.pid)) unlinkSync(LOCK);
        } catch {}
      };
    } catch {
      const holder = Number(readFileSync(LOCK, "utf8") || 0);
      let alive = false;
      try {
        process.kill(holder, 0);
        alive = holder > 0;
      } catch {}
      if (!alive) {
        rmSync(LOCK, { force: true });
        continue;
      }
      if (Date.now() - started > 60 * 60_000) throw new Error(`another local QA run (pid ${holder}) has held ${LOCK} for an hour`);
      if (Date.now() - started < 1000) console.log(`Waiting for another local QA run (pid ${holder}) to finish...`);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

function findPgBin() {
  const candidates = [process.env.RUNOUT_PG_BIN, "/usr/lib/postgresql/16/bin", "/opt/homebrew/opt/postgresql@16/bin", "/usr/local/opt/postgresql@16/bin"];
  return candidates.find((d) => d && existsSync(path.join(d, "initdb")) && existsSync(path.join(d, "pg_ctl")));
}

function readStagingEnv() {
  const file = path.join(ROOT, ".env.qa-local");
  if (!existsSync(file)) return { missing: true };
  const vars = parseEnvFile(readFileSync(file, "utf8"));
  const problem = checkStagingEnv(vars);
  return problem ? { problem: `.env.qa-local ${problem}` } : { vars };
}

/** Where Playwright's Chromium should be, and whether it is there. This script never downloads it. */
function chromiumPath() {
  const r = spawnSync(
    "node",
    ["--input-type=module", "-e", `import { chromium } from "@playwright/test"; import { existsSync } from "node:fs"; const p = chromium.executablePath(); console.log(JSON.stringify({ path: p, ok: existsSync(p) }));`],
    { cwd: path.join(ROOT, "apps/events"), encoding: "utf8" },
  );
  try {
    return JSON.parse(r.stdout.trim());
  } catch {
    return { ok: false, path: "" };
  }
}

const NO_CHROMIUM = "no Chromium on this machine";
const NO_CHROMIUM_HINT =
  "no Playwright Chromium on this machine (`npx playwright install chromium` in apps/events); if the machine can't download it, run with --skip events,venue and dispatch the QA walk-through and Screenshots workflows on the branch instead (docs/process/qa-strategy.md)";

async function reachable(url) {
  try {
    const res = await fetch(new URL("/rest/v1/", url), { method: "HEAD", signal: AbortSignal.timeout(8000) });
    return res.status > 0;
  } catch {
    return false;
  }
}

async function waitForServer(url, ms = 60_000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      await fetch(url, { signal: AbortSignal.timeout(3000) });
      return true;
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  return false;
}

/** Runs Playwright for some projects with a JSON report; returns the exit code and per-project counts. */
async function playwright(app, projects, { out, log, env }) {
  const json = path.join(out, `playwright-${app}.json`);
  rmSync(json, { force: true });
  const args = ["playwright", "test", ...projects.map((p) => `--project=${p}`), "--reporter=list,json"];
  const r = await run("npx", args, { cwd: path.join(ROOT, "apps", app), env: { ...env, PLAYWRIGHT_JSON_OUTPUT_NAME: json }, log, timeoutMin: 30 });
  let counts = {};
  try {
    counts = playwrightCounts(JSON.parse(readFileSync(json, "utf8")));
  } catch {}
  return { code: r.code, projects: counts };
}

const STEP_RUNNERS = {
  async gate({ log }) {
    const files = readdirSync(path.join(ROOT, ".github/scripts")).filter((f) => f.endsWith(".test.mjs")).map((f) => `.github/scripts/${f}`);
    const r = await run("node", ["--test", "--test-reporter=tap", ...files], { log, timeoutMin: 5 });
    const counts = nodeTestCounts(readFileSync(log, "utf8"));
    return { ok: r.code === 0 && counts.fail === 0 && counts.pass > 0, counts };
  },

  async checks({ log, concurrency }) {
    // node --test writes TAP when its output isn't a terminal, which nodeTestCounts reads.
    // --continue: every package reports, even after one fails.
    const r = await run("npx", ["turbo", "run", "lint", "typecheck", "test", "--output-logs=full", "--continue", `--concurrency=${concurrency}`], { log, timeoutMin: 30 });
    const text = readFileSync(log, "utf8");
    const killed = /signal: 'SIGKILL'/.test(text);
    return { ok: r.code === 0, tasks: turboTasks(text), counts: nodeTestCounts(text), ...(killed ? { note: "a test process was killed (SIGKILL), most likely out of memory on a busy machine; run again with --concurrency 1 or when fewer runs share the machine" } : {}) };
  },

  async races({ log }) {
    const bin = findPgBin();
    if (!bin) return { ok: false, note: "no Postgres 16 bin folder; set RUNOUT_PG_BIN (README)" };
    const r = await run("node", ["--conditions=react-server", "--test", "--test-reporter=tap", ...RACE_FILES], { env: baseEnv({ RUNOUT_PG_BIN: bin }), log, timeoutMin: 10 });
    const counts = nodeTestCounts(readFileSync(log, "utf8"));
    // Every race file skips itself without a Postgres; a run that skipped is not a pass.
    return { ok: r.code === 0 && counts.fail === 0 && counts.pass > 0 && counts.skipped === 0, counts };
  },

  async events({ log, out }) {
    if (!chromiumPath().ok) return { ok: false, note: NO_CHROMIUM, hint: NO_CHROMIUM_HINT };
    const env = baseEnv({ ...STAND_IN, CI: "1", QA_DIR: path.join(out, "qa"), SCREENS_DIR: path.join(out, "screenshots") });
    rmSync(path.join(out, "qa"), { recursive: true, force: true });
    rmSync(path.join(out, "screenshots"), { recursive: true, force: true });
    const build = await run("npx", ["next", "build"], { cwd: path.join(ROOT, "apps/events"), env, log, timeoutMin: 15 });
    if (build.code !== 0) return { ok: false, note: "next build failed" };
    const pw = await playwright("events", ["e2e", "screens", "qa"], { out, log, env });
    await run("node", ["e2e/qa-report.ts"], { cwd: path.join(ROOT, "apps/events"), env, log, timeoutMin: 2 });
    const failed = Object.values(pw.projects).some((c) => c.failed > 0);
    return { ok: pw.code === 0 && !failed && Object.keys(pw.projects).length === 3, projects: pw.projects };
  },

  async venue({ log, out }) {
    if (!chromiumPath().ok) return { ok: false, note: NO_CHROMIUM, hint: NO_CHROMIUM_HINT };
    const env = baseEnv({ CI: "1", SCREENS_DIR: path.join(out, "screenshots") });
    const build = await run("npx", ["next", "build"], { cwd: path.join(ROOT, "apps/venue"), env, log, timeoutMin: 10 });
    if (build.code !== 0) return { ok: false, note: "next build failed" };
    const pw = await playwright("venue", ["e2e", "screens"], { out, log, env });
    const failed = Object.values(pw.projects).some((c) => c.failed > 0);
    return { ok: pw.code === 0 && !failed && Object.keys(pw.projects).length === 2, projects: pw.projects };
  },

  async staging({ log, out, required }) {
    const s = readStagingEnv();
    const skip = (note) => (required ? { ok: false, note } : { skip: true, note });
    if (s.missing) return skip("no .env.qa-local (README, Local QA)");
    if (s.problem) return { ok: false, note: s.problem };
    if (!chromiumPath().ok) return { ...skip(NO_CHROMIUM), hint: NO_CHROMIUM_HINT };
    if (!(await reachable(s.vars.NEXT_PUBLIC_SUPABASE_URL))) return skip("staging not reachable from this machine");
    const app = path.join(ROOT, "apps/events");
    const env = baseEnv({ ...s.vars, CI: "1" });
    // This build replaces the stand-in one in apps/events/.next and is removed afterwards, so nothing
    // started there later talks to staging by surprise. It runs last for that reason.
    const build = await run("npx", ["next", "build"], { cwd: app, env, log, timeoutMin: 15 });
    if (build.code !== 0) return { ok: false, note: "next build against staging failed" };
    const port = 3230;
    const fd = openSync(log, "a");
    const server = spawn("npx", ["next", "start", "-p", String(port)], { cwd: app, env, stdio: ["ignore", fd, fd], detached: true });
    const checks = [];
    try {
      const base = `http://localhost:${port}`;
      if (!(await waitForServer(base))) return { ok: false, note: "the staging build didn't start" };
      const health = await fetch(`${base}/api/health`).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
      checks.push(`/api/health ${health.status} ${JSON.stringify(health.body)}`);
      const home = await fetch(base);
      checks.push(`/ ${home.status}`);
      const browser = spawnSync(
        "node",
        [
          "--input-type=module",
          "-e",
          `import { chromium } from "@playwright/test";
           const b = await chromium.launch(); const p = await b.newPage(); const errors = [];
           p.on("pageerror", (e) => errors.push(e.message));
           await p.goto(${JSON.stringify(base)}, { waitUntil: "networkidle" });
           console.log(JSON.stringify({ title: await p.title(), errors })); await b.close();`,
        ],
        { cwd: app, env, encoding: "utf8", timeout: 90_000 },
      );
      const page = JSON.parse(browser.stdout.trim().split("\n").pop() || "{}");
      checks.push(`home page in Chromium: ${page.errors ? `${page.errors.length} page errors` : "did not load"}`);
      writeFileSync(path.join(out, "staging.txt"), checks.join("\n") + "\n");
      const ok = health.status === 200 && health.body?.ok === true && home.status === 200 && Array.isArray(page.errors) && page.errors.length === 0;
      return { ok, note: checks.join("; ") };
    } finally {
      try {
        process.kill(-server.pid, "SIGTERM");
      } catch {}
      closeSync(fd);
      rmSync(path.join(app, ".next"), { recursive: true, force: true });
    }
  },
};

function writeSummary({ out, sha, clean, results, seconds, line }) {
  const lines = [
    `# Local QA run at ${sha.slice(0, 7)}`,
    "",
    `Commit \`${sha}\`${clean ? "" : " with uncommitted changes (this run doesn't stand for the commit)"}. ${Math.round(seconds / 60)} min on ${new Date().toISOString()}.`,
    "",
    "| Step | Result | Time | Detail |",
    "|---|---|---|---|",
    ...results.map((r) => `| ${r.name} | ${r.status} | ${Math.round(r.seconds)}s | ${describeStep(r).replace(/\|/g, "/")}${r.note && r.status !== "skipped" ? `; ${r.note.replace(/\|/g, "/")}` : ""} |`),
    "",
    ...results.filter((r) => r.hint).map((r) => `${r.name}: ${r.hint}`),
    "",
    "Specs run against the stand-in database, as in CI. The server path (RUNOUT_DATABASE_URL) is off: the race tests cover it on local Postgres and runout-dev's preview of dev covers it on staging.",
    "",
    "For the sign-off:",
    "",
    "```",
    line,
    "```",
    "",
  ];
  writeFileSync(path.join(out, "summary.md"), lines.join("\n"));
  writeFileSync(path.join(out, "results.json"), JSON.stringify({ sha, clean, seconds: Math.round(seconds), results, line }, null, 2) + "\n");
}

function gh(args, input) {
  const r = spawnSync("gh", args, { encoding: "utf8", input });
  if (r.status !== 0) throw new Error(`gh ${args.slice(0, 3).join(" ")}: ${r.stderr.trim()}`);
  return r.stdout;
}

/** Clones the screenshots branch (only the folders named), commits what `fill` puts there and pushes. */
async function toScreenshotsBranch({ folders, message, fill }) {
  const url = git("remote", "get-url", "origin");
  const dir = path.join(tmpdir(), `runout-screenshots-${process.pid}`);
  rmSync(dir, { recursive: true, force: true });
  const sh = (...args) => {
    const r = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.trim()}`);
    return r.stdout;
  };
  const clone = spawnSync("git", ["clone", "--quiet", "--filter=blob:none", "--no-checkout", "--branch", "screenshots", "--single-branch", url, dir], { encoding: "utf8" });
  if (clone.status !== 0) throw new Error(`cloning the screenshots branch: ${clone.stderr.trim()}`);
  sh("sparse-checkout", "set", ...folders);
  sh("checkout", "--quiet", "screenshots");
  await fill(dir);
  sh("add", "-A");
  if (spawnSync("git", ["diff", "--cached", "--quiet"], { cwd: dir }).status === 0) return dir;
  sh("-c", "user.name=runout-qa-local", "-c", "user.email=runout-qa-local@users.noreply.github.com", "commit", "--quiet", "-m", message);
  // Other runs push here too; their folders never overlap with this one.
  for (let attempt = 1; attempt <= 5; attempt++) {
    if (spawnSync("git", ["push", "--quiet", "origin", "HEAD:screenshots"], { cwd: dir }).status === 0) return dir;
    await new Promise((r) => setTimeout(r, attempt * 3000));
    sh("fetch", "--quiet", "origin", "screenshots");
    sh("rebase", "--quiet", "origin/screenshots");
  }
  throw new Error("could not push to the screenshots branch");
}

async function publishPr({ out, sha, pr, repo }) {
  const sha7 = sha.slice(0, 7);
  const server = "https://github.com";
  const tree = (p) => `${server}/${repo}/tree/screenshots/${p}`;
  const block = path.join(out, "screenshots-block.md");
  const shots = path.join(out, "screenshots");
  await toScreenshotsBranch({
    folders: ["dev", `pr-${pr}`],
    message: `QA's local run of pull request #${pr} at ${sha7}`,
    fill: async (dir) => {
      if (existsSync(shots) && readdirSync(shots).some((f) => f.endsWith(".png"))) {
        const r = spawnSync("node", [path.join(ROOT, ".github/scripts/screenshots.mjs"), "prepare"], {
          encoding: "utf8",
          env: { ...process.env, SHOTS: shots, BRANCH: dir, BLOCK: block, PR: pr, SHA: sha, REPO: repo, SERVER: server, RUN_URL: tree(`pr-${pr}/local/${sha7}`), MADE_BY: "QA's local run", RUN_LABEL: "summary" },
        });
        if (r.status !== 0) throw new Error(`screenshots.mjs prepare: ${r.stderr.trim()}`);
      }
      const qa = path.join(out, "qa");
      if (existsSync(qa)) {
        rmSync(path.join(dir, `pr-${pr}/qa/${sha7}`), { recursive: true, force: true });
        cpSync(qa, path.join(dir, `pr-${pr}/qa/${sha7}`), { recursive: true });
      }
      const local = path.join(dir, `pr-${pr}/local/${sha7}`);
      mkdirSync(local, { recursive: true });
      const summary = readFileSync(path.join(out, "summary.md"), "utf8");
      const links = [`- Screens: ${tree(`pr-${pr}/${sha7}`)}`, `- QA walk-through (report.md, index.html, shots/): ${tree(`pr-${pr}/qa/${sha7}`)}`];
      writeFileSync(path.join(local, "summary.md"), `${summary}\n${links.join("\n")}\n`);
      cpSync(path.join(out, "results.json"), path.join(local, "results.json"));
    },
  });
  if (existsSync(block)) {
    const { withBlock } = await import(pathToFileURL(path.join(ROOT, ".github/scripts/screenshots.mjs")).href);
    const current = JSON.parse(gh(["api", `repos/${repo}/pulls/${pr}`])).body ?? "";
    const next = withBlock(current, readFileSync(block, "utf8"));
    if (next !== current) gh(["api", "-X", "PATCH", `repos/${repo}/pulls/${pr}`, "--input", "-"], JSON.stringify({ body: next }));
  }
  return tree(`pr-${pr}/local/${sha7}`);
}

async function publishDev({ out, sha }) {
  const shots = path.join(out, "screenshots");
  if (!existsSync(shots) || !readdirSync(shots).some((f) => f.endsWith(".png"))) throw new Error("no pictures to publish; run the events and venue steps");
  await toScreenshotsBranch({
    folders: ["dev"],
    message: `dev at ${sha.slice(0, 7)} (QA's local run)`,
    fill: async (dir) => {
      rmSync(path.join(dir, "dev"), { recursive: true, force: true });
      mkdirSync(path.join(dir, "dev"), { recursive: true });
      for (const f of readdirSync(shots).filter((f) => f.endsWith(".png") || /^screens.*\.json$/.test(f))) cpSync(path.join(shots, f), path.join(dir, "dev", f));
    },
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const steps = chooseSteps(opts);
  if (opts.publishDev && !steps.includes("events")) throw new Error("--publish-dev needs the events step (and venue for its screens)");
  if (!existsSync(path.join(ROOT, "node_modules"))) throw new Error("run `npm ci` first; this script installs nothing");
  const sha = git("rev-parse", "HEAD");
  const clean = git("status", "--porcelain") === "";
  const out = path.resolve(opts.out ?? path.join(ROOT, "qa-local", sha.slice(0, 7)));
  mkdirSync(path.join(out, "logs"), { recursive: true });
  const repo = git("remote", "get-url", "origin").match(/github\.com[:/](.+?)(?:\.git)?$/)?.[1] ?? "sxnmit/runout";

  if (opts.publish) {
    const head = JSON.parse(gh(["api", `repos/${repo}/pulls/${opts.pr}`])).head?.sha;
    if (head !== sha) throw new Error(`HEAD is ${sha.slice(0, 7)} but pull request #${opts.pr}'s head is ${String(head).slice(0, 7)}; check out its head first`);
  }
  if (opts.publishDev) {
    git("fetch", "--quiet", "origin", "dev");
    if (git("rev-parse", "origin/dev") !== sha) throw new Error("--publish-dev runs only on origin/dev's head");
  }
  if ((opts.publish || opts.publishDev) && !clean) throw new Error("the working tree has changes; publish only from a clean checkout");

  const release = await takeLock();
  const results = [];
  const started = Date.now();
  try {
    console.log(`Local QA run at ${sha.slice(0, 7)}${clean ? "" : " (uncommitted changes)"}; logs in ${path.relative(process.cwd(), out) || "."}/logs`);
    for (const name of STEPS) {
      // A step left out still shows in the summary and the Local run line, so the line can't hide it.
      if (!steps.includes(name)) {
        results.push({ name, status: "skipped", seconds: 0, note: opts.only ? "not in --only" : "--skip" });
        console.log(`  ${name.padEnd(8)} skipped (${opts.only ? "not in --only" : "--skip"})`);
        continue;
      }
      const t0 = Date.now();
      const log = path.join(out, "logs", `${name}.log`);
      rmSync(log, { force: true });
      process.stdout.write(`  ${name.padEnd(8)} `);
      let r;
      try {
        r = await STEP_RUNNERS[name]({ log, out, required: opts.staging, concurrency: opts.concurrency });
      } catch (e) {
        r = { ok: false, note: String(e?.message ?? e) };
      }
      const result = { name, status: r.skip ? "skipped" : r.ok ? "passed" : "failed", seconds: (Date.now() - t0) / 1000, ...r };
      delete result.ok;
      delete result.skip;
      results.push(result);
      const said = result.status === "skipped" ? "" : result.note && result.status !== "passed" ? ` (${result.note})` : "";
      console.log(`${result.status.padEnd(7)} ${Math.round(result.seconds)}s  ${describeStep(result)}${said}`);
      if (result.hint) console.log(`           ${result.hint}`);
      if (result.status === "failed" && existsSync(log)) console.log(tail(log).replace(/^/gm, "      | "));
    }
  } finally {
    release();
  }
  const seconds = (Date.now() - started) / 1000;
  const line = localRunLine({ sha, clean, results, seconds });
  writeSummary({ out, sha, clean, results, seconds, line });
  const passed = results.every((r) => r.status !== "failed");
  console.log(`\n${passed ? "PASSED" : "FAILED"} in ${Math.round(seconds / 60)} min. Summary: ${path.join(out, "summary.md")}\n${line}`);
  if (!passed) process.exitCode = 1;

  if (passed && opts.publish) console.log(`Published: ${await publishPr({ out, sha, pr: opts.pr, repo })}`);
  else if (passed && opts.publishDev) {
    await publishDev({ out, sha });
    console.log("Published dev's pictures to the screenshots branch (dev/).");
  } else if (opts.publish || opts.publishDev) console.log("Not published: a step failed.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((e) => {
    console.error(`qa-local: ${e.message}`);
    process.exit(1);
  });
}
