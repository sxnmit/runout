import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The Ignored Build Step for the Vercel projects (scripts/vercel-ignore.sh): runout-dev
// builds only dev, live (`runout`) only main. A path missing from its include list
// skips a dev build that was needed, so the list is checked against the workspace
// packages @runout/events is built from, and the script is run on small fixture
// repos for each case it decides.

const root = fileURLToPath(new URL("../../../", import.meta.url));
const scriptPath = join(root, "apps/events/scripts/vercel-ignore.sh");
const script = readFileSync(scriptPath, "utf8");

type Manifest = {
  name?: string;
  workspaces?: string[];
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
};
const readJson = (path: string): Manifest => JSON.parse(readFileSync(path, "utf8")) as Manifest;

/** Workspace package name to its directory, from the root package.json's workspaces. */
function workspaces(): Map<string, string> {
  const byName = new Map<string, string>();
  for (const pattern of readJson(join(root, "package.json")).workspaces ?? []) {
    const dirs = pattern.endsWith("/*")
      ? readdirSync(join(root, pattern.slice(0, -2)), { withFileTypes: true })
          .filter((d) => d.isDirectory())
          .map((d) => `${pattern.slice(0, -2)}/${d.name}`)
      : [pattern];
    for (const dir of dirs) {
      const manifest = join(root, dir, "package.json");
      if (!existsSync(manifest)) continue;
      const { name } = readJson(manifest);
      if (name) byName.set(name, dir);
    }
  }
  return byName;
}

/** Every workspace directory @runout/events depends on, directly or through another package. */
function eventsWorkspaceDirs(): string[] {
  const byName = workspaces();
  const seen = new Set<string>();
  const queue = ["@runout/events"];
  while (queue.length > 0) {
    const name = queue.shift()!;
    if (seen.has(name)) continue;
    seen.add(name);
    const dir = byName.get(name);
    assert.ok(dir, `${name} is not a workspace package`);
    const m = readJson(join(root, dir, "package.json"));
    // Dev dependencies too: a package's tests excluded below, its source is cheap to include.
    for (const deps of [m.dependencies, m.devDependencies, m.peerDependencies, m.optionalDependencies]) {
      for (const dep of Object.keys(deps ?? {})) if (byName.has(dep)) queue.push(dep);
    }
  }
  return [...seen].map((name) => byName.get(name)!).sort();
}

const includes = [...script.matchAll(/':\(top\)([^']+)'/g)].map((m) => m[1]);

test("every workspace package @runout/events is built from is in the script's include list", () => {
  const dirs = eventsWorkspaceDirs();
  assert.ok(dirs.includes("apps/events"));
  assert.ok(dirs.includes("packages/api"), "expected @runout/api among the dependencies");
  for (const dir of dirs) assert.ok(includes.includes(dir), `${dir} is missing from scripts/vercel-ignore.sh`);
});

test("every path the script includes exists, so a renamed folder cannot silently drop out", () => {
  assert.ok(includes.length > 0);
  for (const path of includes) assert.ok(existsSync(join(root, path)), `${path} does not exist`);
});

// Fixture repos -------------------------------------------------------------

// The caller's environment without its Vercel and git variables, and no user or system git config.
const gitEnv: NodeJS.ProcessEnv = { ...process.env };
for (const key of Object.keys(gitEnv)) if (key.startsWith("VERCEL_") || key.startsWith("GIT_")) delete gitEnv[key];
Object.assign(gitEnv, {
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_AUTHOR_NAME: "Fixture",
  GIT_AUTHOR_EMAIL: "fixture@example.invalid",
  GIT_COMMITTER_NAME: "Fixture",
  GIT_COMMITTER_EMAIL: "fixture@example.invalid",
});

function git(cwd: string, ...args: string[]): string {
  const r = spawnSync("git", args, { cwd, env: gitEnv, encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

function write(repo: string, files: Record<string, string>) {
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), body);
  }
}

const baseFiles = {
  "package.json": "{}\n",
  "package-lock.json": "{}\n",
  "turbo.json": "{}\n",
  "README.md": "# Fixture\n",
  "docs/notes.md": "notes\n",
  ".github/workflows/ci.yml": "on: push\n",
  "apps/events/app/page.tsx": "export default 1;\n",
  "apps/events/tests/a.test.ts": "// test\n",
  "apps/events/e2e/a.spec.ts": "// e2e\n",
  "apps/venue/app/page.tsx": "export default 1;\n",
  "packages/ui/src/index.ts": "export {};\n",
  "packages/domain/src/index.ts": "export {};\n",
  "packages/domain/tests/a.test.ts": "// test\n",
  "packages/db/src/index.ts": "export {};\n",
  "packages/db/supabase/migrations/0001_a.sql": "select 1;\n",
};

type Run = { status: number | null; out: string };
type Case = { change?: Record<string, string>; env?: Record<string, string | undefined> };

/** Commits the base, then `change` on top, and runs the script from apps/events. */
function run({ change, env = {} }: Case): Run {
  const repo = mkdtempSync(join(tmpdir(), "vercel-ignore-"));
  try {
    git(repo, "init", "-q", "-b", "main");
    write(repo, baseFiles);
    cpSync(scriptPath, join(repo, "apps/events/scripts/vercel-ignore.sh"));
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "-m", "base");
    const base = git(repo, "rev-parse", "HEAD");
    if (change) {
      write(repo, change);
      git(repo, "add", "-A");
      git(repo, "commit", "-q", "-m", "change");
    }
    const vars: Record<string, string> = {
      VERCEL_PROJECT_NAME: "runout-dev",
      VERCEL_GIT_COMMIT_REF: "dev",
      VERCEL_GIT_PREVIOUS_SHA: base,
    };
    for (const [k, v] of Object.entries(env)) {
      if (v === undefined) delete vars[k];
      else vars[k] = v;
    }
    const r = spawnSync("bash", ["scripts/vercel-ignore.sh"], {
      cwd: join(repo, "apps/events"),
      env: { ...gitEnv, ...vars },
      encoding: "utf8",
    });
    return { status: r.status, out: r.stdout + r.stderr };
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}

const SKIP = 0;
const BUILD = 1;
const expect = (c: Case, want: number) => {
  const r = run(c);
  assert.equal(r.status, want, `expected exit ${want}, got ${r.status}: ${r.out}`);
  return r.out;
};

// Branches. Each case changes the app, so only the branch rule can skip it.
const appChange = { "apps/events/app/page.tsx": "export default 2;\n" };

test("runout-dev builds dev when the app changed", () => {
  const out = expect({ change: appChange, env: { VERCEL_GIT_COMMIT_REF: "dev" } }, BUILD);
  assert.match(out, /Vercel project: runout-dev, branch: dev\./);
});

test("runout-dev skips main, which is the live project's", () => {
  expect({ change: appChange, env: { VERCEL_GIT_COMMIT_REF: "main" } }, SKIP);
});

test("runout-dev skips a pull request branch, even when the app changed", () => {
  for (const ref of ["agent/123-qa-in-actions", "feature", "dev-old", "main2", "screenshots"]) {
    expect({ change: appChange, env: { VERCEL_GIT_COMMIT_REF: ref } }, SKIP);
  }
  // A redeploy or a branch's first deployment is skipped too: the branch is checked first.
  expect({ change: appChange, env: { VERCEL_GIT_COMMIT_REF: "agent/1-x", VERCEL_GIT_PREVIOUS_SHA: undefined } }, SKIP);
  expect({ env: { VERCEL_GIT_COMMIT_REF: "agent/1-x" } }, SKIP);
});

test("runout-dev builds a preview/ branch deployed by hand; live and unknown projects skip it", () => {
  expect({ change: appChange, env: { VERCEL_GIT_COMMIT_REF: "preview/ui-makeover" } }, BUILD);
  expect({ env: { VERCEL_GIT_COMMIT_REF: "preview/ui-makeover", VERCEL_GIT_PREVIOUS_SHA: undefined } }, BUILD);
  for (const project of ["runout", "other", undefined]) {
    expect({ change: appChange, env: { VERCEL_PROJECT_NAME: project, VERCEL_GIT_COMMIT_REF: "preview/ui-makeover" } }, SKIP);
  }
});

test("a missing or empty branch is skipped, whatever the project", () => {
  for (const project of ["runout-dev", "runout", undefined]) {
    expect({ change: appChange, env: { VERCEL_PROJECT_NAME: project, VERCEL_GIT_COMMIT_REF: undefined } }, SKIP);
    expect({ change: appChange, env: { VERCEL_PROJECT_NAME: project, VERCEL_GIT_COMMIT_REF: "" } }, SKIP);
  }
});

test("live builds main: with the app changed, with docs only, on a first deployment and on a redeploy", () => {
  const live = { VERCEL_PROJECT_NAME: "runout", VERCEL_GIT_COMMIT_REF: "main" };
  const out = expect({ change: appChange, env: live }, BUILD);
  assert.match(out, /Vercel project: runout, branch: main\./);
  assert.match(out, /Live project on main: building\./);
  expect({ change: { "README.md": "# Changed\n" }, env: live }, BUILD);
  expect({ change: { "README.md": "# Changed\n" }, env: { ...live, VERCEL_GIT_PREVIOUS_SHA: undefined } }, BUILD);
  expect({ env: live }, BUILD);
});

test("main builds when the project name does not reach the step, so live never stops building main", () => {
  expect({ change: { "README.md": "# Changed\n" }, env: { VERCEL_PROJECT_NAME: undefined, VERCEL_GIT_COMMIT_REF: "main" } }, BUILD);
  expect({ change: { "README.md": "# Changed\n" }, env: { VERCEL_PROJECT_NAME: "", VERCEL_GIT_COMMIT_REF: "main" } }, BUILD);
  expect({ change: appChange, env: { VERCEL_PROJECT_NAME: "something-else", VERCEL_GIT_COMMIT_REF: "main" } }, BUILD);
});

test("vercel.json deploys only dev and main, so pull request branches spend no deployment", () => {
  const config = JSON.parse(readFileSync(join(root, "apps/events/vercel.json"), "utf8")) as {
    ignoreCommand?: string;
    git?: { deploymentEnabled?: Record<string, boolean> };
  };
  assert.equal(config.ignoreCommand, "bash scripts/vercel-ignore.sh");
  // Vercel deploys a branch when any rule matching it is true, so the only true rules are the two exact names.
  assert.deepEqual(config.git?.deploymentEnabled, { "**": false, dev: true, main: true });
});

// Paths, on dev.
test("a docs-only push is skipped", () => {
  expect({ change: { "README.md": "# Changed\n", "docs/notes.md": "more\n", "apps/events/NOTES.md": "x\n" } }, SKIP);
});

test("a push that only touches .github or another app is skipped", () => {
  expect({ change: { ".github/workflows/ci.yml": "on: pull_request\n", "apps/venue/app/page.tsx": "export default 2;\n" } }, SKIP);
});

test("a test-only push is skipped", () => {
  expect(
    { change: { "apps/events/tests/a.test.ts": "// b\n", "apps/events/e2e/a.spec.ts": "// b\n", "packages/domain/tests/a.test.ts": "// b\n" } },
    SKIP,
  );
});

test("a migration-only push is skipped", () => {
  expect({ change: { "packages/db/supabase/migrations/0002_b.sql": "select 2;\n" } }, SKIP);
});

test("a change to apps/events builds", () => {
  expect({ change: { "apps/events/app/page.tsx": "export default 2;\n" } }, BUILD);
});

test("a change to packages/ui builds", () => {
  expect({ change: { "packages/ui/src/index.ts": "export const x = 1;\n" } }, BUILD);
});

test("a change to the lockfile builds", () => {
  expect({ change: { "package-lock.json": '{"a":1}\n' } }, BUILD);
});

test("a redeploy of the same commit builds", () => {
  const out = expect({}, BUILD);
  assert.match(out, /redeploy/);
});

test("a missing or unknown base builds", () => {
  expect({ change: { "README.md": "# Changed\n" }, env: { VERCEL_GIT_PREVIOUS_SHA: undefined } }, BUILD);
  expect({ change: { "README.md": "# Changed\n" }, env: { VERCEL_GIT_PREVIOUS_SHA: "" } }, BUILD);
  expect({ change: { "README.md": "# Changed\n" }, env: { VERCEL_GIT_PREVIOUS_SHA: "0".repeat(40) } }, BUILD);
});

test("the live project skips every branch but main, even when the app changed", () => {
  for (const ref of ["dev", "agent/123-qa-in-actions", "screenshots"]) {
    expect({ change: appChange, env: { VERCEL_PROJECT_NAME: "runout", VERCEL_GIT_COMMIT_REF: ref } }, SKIP);
  }
  expect({ change: appChange, env: { VERCEL_PROJECT_NAME: "runout", VERCEL_GIT_COMMIT_REF: "dev", VERCEL_GIT_PREVIOUS_SHA: undefined } }, SKIP);
});

test("an unknown or missing project name on dev falls through to the path check", () => {
  expect({ change: { "README.md": "# Changed\n" }, env: { VERCEL_PROJECT_NAME: undefined } }, SKIP);
  expect({ change: appChange, env: { VERCEL_PROJECT_NAME: "something-else" } }, BUILD);
});
