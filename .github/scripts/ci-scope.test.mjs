import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { decide, fullRunReasons, missingBase } from "./ci-scope.mjs";

const full = (paths) => decide({ base: "origin/dev", paths }).full;

test("shared config forces a full run", () => {
  for (const p of [
    "package.json",
    "package-lock.json",
    "turbo.json",
    "apps/events/turbo.json",
    "tsconfig.json",
    "tsconfig.base.json",
    "packages/api/tsconfig.json",
    "apps/events/tsconfig.build.json",
    "eslint.config.mjs",
    "apps/venue/eslint.config.mjs",
    "packages/ui/eslint.config.ts",
    ".eslintrc.json",
    ".eslintrc",
    ".github/workflows/ci.yml",
    ".github/workflows/process-gate.yml",
    ".github/scripts/qa-local.mjs",
    ".github/scripts/ci-scope.test.mjs",
    ".nvmrc",
    ".node-version",
  ]) {
    assert.equal(full([p]), true, p);
  }
});

test("product code, a package's own manifest, docs and other .github files stay light", () => {
  for (const p of [
    "apps/events/app/page.tsx",
    "packages/domain/src/engine.ts",
    "packages/api/package.json",
    "packages/db/supabase/migrations/0020_x.sql",
    "docs/decisions/0013-local-qa-gate.md",
    "README.md",
    ".github/pull_request_template.md",
    ".github/ISSUE_TEMPLATE/defect.yml",
    ".github/scripts/README.md",
    ".gitignore",
    "apps/events/tsconfig.json.bak",
    "apps/events/my-turbo.json",
  ]) {
    assert.equal(full([p]), false, p);
  }
});

test("one shared file among many is enough, and every one is named", () => {
  const reasons = fullRunReasons(["apps/events/app/page.tsx", "package-lock.json", "", ".github/workflows/ci.yml"]);
  assert.deepEqual(reasons.map((r) => r.file), ["package-lock.json", ".github/workflows/ci.yml"]);
  const d = decide({ base: "origin/dev", paths: ["apps/events/app/page.tsx", "package-lock.json"] });
  assert.equal(d.full, true);
  assert.match(d.why[0], /^package-lock\.json: the lockfile/);
});

test("no base or no diff fails safe to a full run", () => {
  assert.equal(missingBase(""), true);
  assert.equal(missingBase(undefined), true);
  assert.equal(missingBase("0000000000000000000000000000000000000000"), true);
  assert.equal(missingBase("origin/dev"), false);
  assert.equal(decide({ base: "0".repeat(40), paths: [] }).full, true);
  assert.equal(decide({ base: "origin/dev", paths: null }).full, true);
  const light = decide({ base: "origin/dev", paths: ["apps/events/app/page.tsx", ""] });
  assert.equal(light.full, false);
  assert.match(light.why[0], /^1 changed files/);
});

test("command line: diffs base...HEAD in a real repo and writes GITHUB_OUTPUT", () => {
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "ci-scope.mjs");
  const dir = mkdtempSync(path.join(tmpdir(), "ci-scope-"));
  try {
    const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
    git("init", "-q", "-b", "dev");
    git("config", "user.email", "t@example.invalid");
    git("config", "user.name", "t");
    mkdirSync(path.join(dir, "apps/events"), { recursive: true });
    writeFileSync(path.join(dir, "apps/events/page.tsx"), "1");
    git("add", ".");
    git("commit", "-qm", "base");
    const base = git("rev-parse", "HEAD").trim();
    const run = (arg) => {
      const out = path.join(dir, "out.txt");
      writeFileSync(out, "");
      const stdout = execFileSync(process.execPath, [script, arg], { cwd: dir, encoding: "utf8", env: { ...process.env, GITHUB_OUTPUT: out } });
      return { stdout, output: readFileSync(out, "utf8") };
    };

    writeFileSync(path.join(dir, "apps/events/page.tsx"), "2");
    git("commit", "-qam", "app only");
    assert.equal(run(base).output, "full=false\n");

    writeFileSync(path.join(dir, "package.json"), "{}");
    git("add", ".");
    git("commit", "-qm", "root manifest");
    const r = run(base);
    assert.equal(r.output, "full=true\n");
    assert.match(r.stdout, /package\.json: the root package\.json/);

    assert.equal(run("no-such-ref").output, "full=true\n", "a diff git can't make");
    assert.equal(run("0".repeat(40)).output, "full=true\n", "a new branch's first push");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
