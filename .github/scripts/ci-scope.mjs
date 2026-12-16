#!/usr/bin/env node
// Decides whether CI's light run (Turborepo --affected) is enough, or the change touches shared
// config that every package depends on, so CI must lint, type-check and test every package.
// Run by .github/workflows/ci.yml on pull requests into dev and pushes to dev; no packages, only Node.
//
// Why: turbo 2.11's --affected selects no package for a change to .github/** or the root package.json,
// and only the directly touched packages for a lockfile bump; only turbo.json selects everything
// (checked with --dry=json on throwaway commits, Reviewer on #251). So CI decides this itself.
//
//   node .github/scripts/ci-scope.mjs <base>
//
// Compares <base>...HEAD with git diff --name-only, prints why, and writes full=true or full=false to
// $GITHUB_OUTPUT. A missing base (a new branch's push), or a diff git can't make, means full=true.

import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** Changes that reach every package's lint, types or tests. Each is a path relative to the repo root. */
export const FULL_RUN_RULES = [
  { re: /^package\.json$/, why: "the root package.json (workspaces, scripts, shared dev tools)" },
  { re: /(^|\/)package-lock\.json$/, why: "the lockfile (turbo selects only the packages it names directly)" },
  { re: /(^|\/)turbo\.json$/, why: "turbo.json (task graph)" },
  { re: /(^|\/)tsconfig[^/]*\.json$/, why: "a TypeScript config" },
  { re: /(^|\/)(eslint\.config\.[cm]?[jt]s|\.eslintrc(\.[\w]+)?)$/, why: "an ESLint config" },
  { re: /^\.github\/workflows\//, why: "a workflow" },
  { re: /^\.github\/scripts\//, why: "a CI or gate script" },
  { re: /(^|\/)\.(nvmrc|node-version)$/, why: "the Node version" },
];

/** A base git can't diff against: empty, or the all-zero sha GitHub sends for a new branch's first push. */
export function missingBase(base) {
  return !base || /^0+$/.test(base);
}

/** Each changed path that forces a full run, with the rule's reason. Markdown never does. */
export function fullRunReasons(paths) {
  const out = [];
  for (const p of paths) {
    const file = p.trim();
    if (!file || /\.md$/i.test(file)) continue;
    const rule = FULL_RUN_RULES.find((r) => r.re.test(file));
    if (rule) out.push({ file, why: rule.why });
  }
  return out;
}

/** The whole decision. `paths` is null when the diff couldn't be made. */
export function decide({ base, paths }) {
  if (missingBase(base)) return { full: true, why: ["no base commit to compare with (a new branch's first push)"] };
  if (paths === null) return { full: true, why: [`git couldn't diff ${base}...HEAD`] };
  const reasons = fullRunReasons(paths);
  if (reasons.length) return { full: true, why: reasons.map((r) => `${r.file}: ${r.why}`) };
  return { full: false, why: [`${paths.filter((p) => p.trim()).length} changed files, none shared config; affected packages only`] };
}

function changedPaths(base) {
  try {
    return execFileSync("git", ["diff", "--name-only", "--no-renames", `${base}...HEAD`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
      .split("\n")
      .filter(Boolean);
  } catch {
    return null;
  }
}

function main() {
  const base = process.argv[2] ?? "";
  const result = decide({ base, paths: missingBase(base) ? [] : changedPaths(base) });
  console.log(result.full ? "Full run (every package):" : "Light run:");
  for (const line of result.why) console.log(`- ${line}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `full=${result.full}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
