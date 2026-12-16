import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { RACE_FILES, checkStagingEnv, chooseSteps, describeStep, localRunLine, nodeTestCounts, parseArgs, parseEnvFile, playwrightCounts, turboTasks } from "./qa-local.mjs";
import { withBlock } from "./screenshots.mjs";

const SHA = "c".repeat(40);

test("options: steps, publishing and their mistakes", () => {
  assert.deepEqual(chooseSteps(parseArgs([])), ["gate", "checks", "races", "events", "venue", "staging"]);
  assert.deepEqual(chooseSteps(parseArgs(["--skip", "events,venue"])), ["gate", "checks", "races", "staging"]);
  assert.deepEqual(chooseSteps(parseArgs(["--only", "venue,gate"])), ["gate", "venue"], "always in the run's order");
  assert.equal(parseArgs(["--publish", "--pr", "251"]).pr, "251");
  assert.throws(() => parseArgs(["--publish"]), /needs --pr/);
  assert.throws(() => parseArgs(["--pr", "12a"]), /pull request number/);
  assert.throws(() => parseArgs(["--only", "lint"]), /unknown step/);
  assert.throws(() => parseArgs(["--publish", "--pr", "1", "--publish-dev"]), /not both/);
  assert.throws(() => parseArgs(["--out"]), /needs a value/);
  assert.throws(() => parseArgs(["--staging", "--skip", "staging"]), /contradict/);
});

test("node --test counts: TAP and spec, summed over turbo's packages", () => {
  const text = [
    "@runout/domain:test: # tests 120",
    "@runout/domain:test: # pass 119",
    "@runout/domain:test: # fail 1",
    "@runout/api:test: ℹ tests 30",
    "@runout/api:test: ℹ pass 28",
    "@runout/api:test: ℹ skipped 2",
    "ok 1 - # pass 99 in a test name is not a count",
  ].join("\n");
  assert.deepEqual(nodeTestCounts(text), { pass: 147, fail: 1, skipped: 2, cancelled: 0, todo: 0, runs: 2 });
  assert.deepEqual(turboTasks(" Tasks:    20 successful, 21 total\nCached:    3 cached, 21 total"), { ok: 20, total: 21 });
  assert.equal(turboTasks("nothing"), null);
});

test("Playwright counts: per project, a retry that passed is flaky, not failed", () => {
  const report = {
    suites: [
      {
        specs: [{ tests: [{ projectName: "e2e", status: "expected" }, { projectName: "screens", status: "expected" }] }],
        suites: [{ specs: [{ tests: [{ projectName: "e2e", status: "flaky" }, { projectName: "e2e", status: "unexpected" }, { projectName: "qa", status: "skipped" }] }] }],
      },
    ],
  };
  assert.deepEqual(playwrightCounts(report), {
    e2e: { passed: 1, failed: 1, flaky: 1, skipped: 0 },
    screens: { passed: 1, failed: 0, flaky: 0, skipped: 0 },
    qa: { passed: 0, failed: 0, flaky: 0, skipped: 1 },
  });
  assert.deepEqual(playwrightCounts(null), {});
});

test("the Local run line: every step's counts, and a dirty tree says so", () => {
  const results = [
    { name: "gate", status: "passed", counts: { pass: 63, fail: 0 } },
    { name: "checks", status: "passed", tasks: { ok: 21, total: 21 }, counts: { pass: 1204, fail: 0 } },
    { name: "races", status: "failed", counts: { pass: 12, fail: 2 } },
    { name: "events", status: "passed", projects: { e2e: { passed: 39, failed: 0, flaky: 1, skipped: 0 }, screens: { passed: 18, failed: 0, flaky: 0, skipped: 0 } } },
    { name: "venue", status: "skipped", note: "--skip" },
    { name: "staging", status: "passed" },
  ];
  assert.equal(
    localRunLine({ sha: SHA, clean: true, results, seconds: 754 }),
    `Local run: ${SHA} gate 63/63, checks 21/21 tasks (1,204/1,204 tests), races 12/14 FAILED, e2e 40/40 (1 flaky), screens 18/18, venue skipped (--skip), staging smoke ok; 13 min`,
  );
  assert.match(localRunLine({ sha: SHA, clean: false, results: [], seconds: 0 }), /uncommitted changes, not this commit/);
  assert.equal(describeStep({ name: "venue", status: "passed", projects: { e2e: { passed: 3, failed: 0, flaky: 0, skipped: 0 } } }), "venue e2e 3/3");
});

test("staging values: only the staging project, never live and never a secret key", () => {
  const url = "https://wqctskqgnrhqljthjxus.supabase.co";
  assert.equal(checkStagingEnv({ NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_ANON_KEY: "sb_publishable_x" }), null);
  assert.equal(checkStagingEnv({ NEXT_PUBLIC_SUPABASE_URL: `${url}/`, NEXT_PUBLIC_SUPABASE_ANON_KEY: "sb_publishable_x" }), null);
  assert.match(checkStagingEnv({ NEXT_PUBLIC_SUPABASE_URL: "https://bjoxyyokiughtvhoiijn.supabase.co", NEXT_PUBLIC_SUPABASE_ANON_KEY: "k" }), /live/);
  assert.match(checkStagingEnv({ NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co", NEXT_PUBLIC_SUPABASE_ANON_KEY: "k" }), /staging/);
  assert.match(checkStagingEnv({ NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_ANON_KEY: "sb_secret_x" }), /secret/);
  assert.match(checkStagingEnv({ NEXT_PUBLIC_SUPABASE_URL: url }), /needs/);
  const jwt = (claims) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.sig`;
  assert.equal(checkStagingEnv({ NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_ANON_KEY: jwt({ role: "anon", ref: "wqctskqgnrhqljthjxus" }) }), null);
  assert.match(checkStagingEnv({ NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_ANON_KEY: jwt({ role: "service_role", ref: "wqctskqgnrhqljthjxus" }) }), /secret|anon/);
  assert.deepEqual(parseEnvFile("# note\nA=1\n B = 'two' \n#C=3\n"), { A: "1", B: "two" });
});

test("screenshots block: replaced between the markers, else added above the footer", () => {
  const block = "<!-- screenshots:start -->\nnew\n<!-- screenshots:end -->";
  assert.equal(withBlock("Intro\n<!-- screenshots:start -->\nold\n<!-- screenshots:end -->\nEnd", block), `Intro\n${block}\nEnd`);
  assert.equal(withBlock("Intro\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_", block), `Intro\n\n${block}\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_`);
  assert.equal(withBlock("Intro", block), `Intro\n\n${block}\n`);
});

test("RACE_FILES are exactly the files CI's races job runs", () => {
  const ci = readFileSync(new URL("../workflows/ci.yml", import.meta.url), "utf8");
  const line = ci.split("\n").find((l) => /--test packages\/db\/tests\/races\.test\.ts/.test(l));
  assert.ok(line, "ci.yml has a races run line");
  assert.deepEqual(line.trim().split(/\s+/).filter((w) => w.endsWith(".test.ts")), RACE_FILES);
});
