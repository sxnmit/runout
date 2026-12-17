// Puts the pictures from the screens specs (apps/events/e2e/screens.spec.ts and
// apps/venue/e2e/screens.spec.ts) into a pull request. Each spec writes its titles
// to its own screens*.json in the same folder.
// Run by .github/workflows/screenshots.yml and by QA's local run (.github/scripts/qa-local.mjs
// --publish); no packages, only Node.
//
//   node screenshots.mjs prepare   copies this run's pictures into the screenshots
//                                  branch checkout and writes the block for the PR body
//   node screenshots.mjs failed    writes a block that says the pictures could not be made
//   node screenshots.mjs body      puts the block into the PR body, between the markers
//
// Environment: SHOTS (this run's pictures), BRANCH (checkout of the screenshots branch),
// BLOCK (the block's file), PR, SHA, REPO, SERVER, RUN_URL, GH_TOKEN; optional MADE_BY
// (who made the pictures, "CI" unless set) and RUN_LABEL (the run link's words, "run" unless set).

import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const START = "<!-- screenshots:start -->";
const END = "<!-- screenshots:end -->";
const DEVICES = ["phone", "desktop", "tv", "tv720"];
const WIDTH = { phone: 220, desktop: 420, tv: 420, tv720: 420 };

const env = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const hash = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

/**
 * The titles from every screens*.json, by screen name. A name becomes part of a file
 * path and a link, so only lower-case letters, digits and hyphens are taken, and a name
 * in two files is refused rather than one app's picture silently replacing the other's.
 */
function readTitles(shots, titleFiles) {
  const titles = {};
  const from = {};
  for (const f of titleFiles) {
    for (const [name, title] of Object.entries(JSON.parse(readFileSync(path.join(shots, f), "utf8")))) {
      if (!/^[a-z0-9-]+$/.test(name)) throw new Error(`Screen name ${JSON.stringify(name)} in ${f} may use only lower-case letters, digits and hyphens`);
      if (from[name]) throw new Error(`Screen name "${name}" is in both ${from[name]} and ${f}; rename one of them`);
      from[name] = f;
      titles[name] = title;
    }
  }
  return titles;
}

function prepare() {
  const shots = env("SHOTS");
  const branch = env("BRANCH");
  const sha7 = env("SHA").slice(0, 7);
  const dir = `pr-${env("PR")}/${sha7}`;
  const titleFiles = readdirSync(shots).filter((f) => /^screens.*\.json$/.test(f)).sort();
  const titles = readTitles(shots, titleFiles);
  const baseline = path.join(branch, "dev");
  const hasBaseline = existsSync(path.join(baseline, "screens.json"));
  const url = (file) => `${env("SERVER")}/${env("REPO")}/blob/screenshots/${file}`;
  const img = (file, device) => `<a href="${url(file)}"><img src="${url(file)}?raw=true" width="${WIDTH[device]}" alt=""></a>`;

  mkdirSync(path.join(branch, dir, "after"), { recursive: true });
  const rows = { changed: [], added: [], same: [] };
  for (const [name, title] of Object.entries(titles)) {
    for (const device of DEVICES) {
      const file = `${name}.${device}.png`;
      if (!existsSync(path.join(shots, file))) continue;
      const after = `${dir}/after/${file}`;
      copyFileSync(path.join(shots, file), path.join(branch, after));
      const label = `${title} (${device})`;
      const old = path.join(baseline, file);
      if (!existsSync(old)) {
        rows.added.push(`| ${label} | new | ${img(after, device)} |`);
      } else if (hash(old) === hash(path.join(shots, file))) {
        rows.same.push(`| ${label} | ${img(after, device)} |`);
      } else {
        // A copy of dev's picture, so the "before" stays put when dev moves on.
        const before = `${dir}/before/${file}`;
        mkdirSync(path.join(branch, dir, "before"), { recursive: true });
        copyFileSync(old, path.join(branch, before));
        rows.changed.push(`| ${label} | ${img(before, device)} | ${img(after, device)} |`);
      }
    }
  }

  const count = (n, word) => `${n} ${word}`;
  const summary = hasBaseline
    ? `Compared with \`dev\`: ${count(rows.changed.length, "changed")}, ${count(rows.added.length, "new")}, ${count(rows.same.length, "the same")}.`
    : "There is no picture of `dev` to compare with yet, so every screen is shown as new.";
  const lines = [
    START,
    "### Screenshots",
    "",
    `Made by ${process.env.MADE_BY || "CI"} on test data at commit ${sha7} ([${process.env.RUN_LABEL || "run"}](${env("RUN_URL")})), from \`apps/events/e2e/screens.spec.ts\` and \`apps/venue/e2e/screens.spec.ts\`. ${summary}`,
    "",
  ];
  const shown = [...rows.changed, ...rows.added];
  if (shown.length) lines.push("| Screen | Before (dev) | After (this PR) |", "|---|---|---|", ...shown, "");
  else lines.push("No screen looks different from `dev`.", "");
  if (rows.same.length) {
    lines.push(`<details><summary>Unchanged screens (${rows.same.length})</summary>`, "", "| Screen | This PR |", "|---|---|", ...rows.same, "", "</details>", "");
  }
  lines.push(END);
  writeFileSync(env("BLOCK"), lines.join("\n"));
}

function failed() {
  const lines = [
    START,
    "### Screenshots",
    "",
    `The screenshots job could not make the pictures for commit ${env("SHA").slice(0, 7)}. See the [run](${env("RUN_URL")}).`,
    END,
  ];
  writeFileSync(env("BLOCK"), lines.join("\n"));
}

/** The description with the block between the markers, or added above the footer when it has none. */
export function withBlock(current, block) {
  // Only markers on lines of their own count, so a description that mentions them in passing keeps its text.
  const existing = current.match(/^<!-- screenshots:start -->\r?$[\s\S]*?^<!-- screenshots:end -->(?=\r?$)/m);
  if (existing) return current.replace(existing[0], () => block);
  // Above the "Generated with" footer (and its rule) if there is one, so the footer stays last.
  const footer = current.search(/^(---\r?\n)?.*Generated (with|by) \[Claude Code\].*$/m);
  return footer >= 0 ? `${current.slice(0, footer)}${block}\n\n${current.slice(footer)}` : `${current.trimEnd()}\n\n${block}\n`;
}

async function body() {
  const api = `https://api.github.com/repos/${env("REPO")}/pulls/${env("PR")}`;
  const headers = {
    authorization: `Bearer ${env("GH_TOKEN")}`,
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
  };
  const res = await fetch(api, { headers });
  if (!res.ok) throw new Error(`reading the pull request: ${res.status}`);
  const current = (await res.json()).body ?? "";
  const next = withBlock(current, readFileSync(env("BLOCK"), "utf8"));
  if (next === current) return;
  const patch = await fetch(api, { method: "PATCH", headers, body: JSON.stringify({ body: next }) });
  if (!patch.ok) throw new Error(`updating the pull request: ${patch.status}`);
}

// Run as a script only; qa-local.mjs imports withBlock without running a command.
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const command = process.argv[2];
  if (command === "prepare") prepare();
  else if (command === "failed") failed();
  else if (command === "body") await body();
  else throw new Error(`unknown command ${command}`);
}
