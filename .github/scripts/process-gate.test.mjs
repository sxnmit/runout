import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  REQUIRED_SECTIONS,
  classify,
  currentSignoffs,
  evaluate,
  findIssueRefs,
  isPlaceholder,
  parseSections,
  parseSignoff,
  summary,
} from "./process-gate.mjs";

const REPO = "sxnmit/runout";
const HEAD = "a".repeat(40);
const OLD = "b".repeat(40);
const template = readFileSync(new URL("../pull_request_template.md", import.meta.url), "utf8");

const filled = (ticket = "Closes #41") =>
  [
    "## Ticket",
    ticket,
    "## Before",
    "Directors could start a tournament but not stop it.",
    "## After",
    "Directors can stop and delete a tournament; players see it as cancelled.",
    "## How",
    "A cancel action in packages/domain and a button in the shell.",
    "## Decisions and assumptions",
    "None",
    "## Test evidence",
    "- engine.test.ts: cancel rules",
    "## Sign-offs",
    "<!-- comments -->",
    "<!-- screenshots:start -->",
    "<!-- screenshots:end -->",
  ].join("\n");

let id = 0;
const comment = (body, extra = {}) => ({
  id: ++id,
  body,
  author_association: "OWNER",
  created_at: `2026-12-13T10:${String(id).padStart(2, "0")}:00Z`,
  html_url: `https://github.com/${REPO}/pull/1#issuecomment-${id}`,
  ...extra,
});
const signoff = (role, verdict = "approved", head = HEAD, body = "Read the diff against AGENTS.md.") =>
  comment(`Sign-off: ${role}: ${verdict}\nHead: ${head}\n${body}`);
const issue41 = { 41: { exists: true, pullRequest: false } };

test("the unfilled template fails on every section a person must write, and only those", () => {
  const sections = parseSections(template);
  assert.deepEqual([...sections.keys()], REQUIRED_SECTIONS);
  const result = evaluate({ body: template, files: ["apps/events/app/page.tsx"], comments: [], headSha: HEAD, repo: REPO });
  const failedSections = result.checks.filter((c) => !c.ok && c.name.startsWith("Section")).map((c) => c.name);
  assert.deepEqual(
    failedSections,
    REQUIRED_SECTIONS.filter((s) => s !== "Sign-offs").map((s) => `Section "${s}"`),
  );
  assert.ok(template.includes("\n<!-- screenshots:start -->\n<!-- screenshots:end -->"), "the screenshots job needs both markers on their own lines");
});

test("placeholders: comments, blanks and stand-ins don't count as filled in", () => {
  for (const text of ["", "  \n", "<!-- what changed -->", "TODO", "tbd", "N/A", "...", "-", "Fill in later"]) {
    assert.equal(isPlaceholder(text), true, JSON.stringify(text));
  }
  for (const text of ["None", "Closes #4", "Players could not unregister.", "<!-- x --> Real text"]) {
    assert.equal(isPlaceholder(text), false, JSON.stringify(text));
  }
});

test("sections: headings inside code fences are text, deeper headings stay inside their section", () => {
  const s = parseSections("## How\nA\n```\n## Ticket\n```\n### Detail\nB\n## Ticket\n#3");
  assert.deepEqual([...s.keys()], ["How", "Ticket"]);
  assert.match(s.get("How"), /### Detail\nB/);
  assert.equal(s.get("Ticket").trim(), "#3");
});

test("issue references: #N, Closes #N and links to this repo's issues, but not other repos or anchors", () => {
  assert.deepEqual(findIssueRefs("Closes #41 and #7", REPO), [41, 7]);
  assert.deepEqual(findIssueRefs("https://github.com/sxnmit/runout/issues/80", REPO), [80]);
  assert.deepEqual(findIssueRefs("https://github.com/other/repo/issues/80 and page#12 and &#39;", REPO), []);
  assert.deepEqual(findIssueRefs("<!-- Closes #N --> nothing", REPO), []);
});

test("classify: which sign-offs the changed files call for", () => {
  assert.deepEqual(classify(["docs/process/workflow.md", "AGENTS.md"]), { ui: false, backend: false, product: false, gate: false });
  assert.equal(classify(["apps/events/app/live/[id]/page.tsx"]).ui, true);
  assert.equal(classify(["apps/venue/components/floor.tsx"]).ui, true);
  assert.equal(classify(["packages/ui/src/button.tsx"]).ui, true);
  assert.equal(classify(["apps/events/app/globals.css"]).ui, true);
  assert.equal(classify(["apps/events/lib/use-event.ts"]).ui, true);
  for (const f of ["packages/db/supabase/migrations/0010_x.sql", "packages/api/src/signup.ts", "packages/mcp/src/server.ts", "packages/domain/src/engine.ts"]) {
    assert.deepEqual([classify([f]).backend, classify([f]).ui], [true, false], f);
  }
  // A route handler is backend, not a screen.
  assert.deepEqual(classify(["apps/events/app/api/cron/route.ts"]), { ui: false, backend: true, product: true, gate: false });
  // Tests alone change no behaviour, but they are still product code for the Ticket rule.
  assert.deepEqual(classify(["apps/events/e2e/screens.spec.ts", "packages/db/tests/db.test.ts"]), { ui: false, backend: false, product: true, gate: false });
  assert.equal(classify(["package-lock.json"]).product, true);
  assert.equal(classify([".github/scripts/process-gate.mjs"]).gate, true);
});

test("sign-off format: role, verdict, full head sha and a body", () => {
  assert.deepEqual(parseSignoff(`Sign-off: Reviewer: approved\nHead: ${HEAD}\nLooks right.`), { role: "Reviewer", verdict: "approved", head: HEAD, body: "Looks right." });
  assert.deepEqual(parseSignoff(`\n  sign-off: ui qa: Changes requested\nhead: \`${HEAD.toUpperCase()}\`\nThe button overlaps on 390px.`), {
    role: "UI QA",
    verdict: "changes requested",
    head: HEAD,
    body: "The button overlaps on 390px.",
  });
  assert.equal(parseSignoff("LGTM"), null);
  assert.equal(parseSignoff("Thanks. Sign-off: Reviewer: approved"), null);
  assert.match(parseSignoff(`Sign-off: Reviewer: lgtm\nHead: ${HEAD}\nx`).error, /first line/);
  assert.match(parseSignoff(`Sign-off: Engineer: approved\nHead: ${HEAD}\nx`).error, /unknown role/);
  assert.match(parseSignoff("Sign-off: Reviewer: approved\nHead: abc1234\nx").error, /40-character/);
  assert.match(parseSignoff(`Sign-off: Reviewer: approved\nHead: ${HEAD}\n\n`).error, /at least one line/);
});

test("current sign-offs: latest per role for this head, older heads and strangers don't count", () => {
  const comments = [
    signoff("Reviewer", "approved", OLD),
    signoff("Reviewer", "approved"),
    signoff("Reviewer", "changes requested"),
    signoff("Backend QA", "approved"),
    signoff("UI QA", "approved", HEAD, "Walked it at 390 and 1440."),
  ];
  comments[4].author_association = "NONE";
  const { latest, stale } = currentSignoffs(comments, HEAD);
  assert.equal(latest.Reviewer.verdict, "changes requested");
  assert.equal(latest["Backend QA"].verdict, "approved");
  assert.equal(latest["UI QA"], undefined);
  assert.deepEqual(stale.map((s) => s.role), ["Reviewer"]);
});

test("gate: a docs-only Process pull request needs the filled template and the Reviewer only", () => {
  const files = ["docs/process/workflow.md", ".github/pull_request_template.md"];
  const without = evaluate({ body: filled("Process"), files, comments: [], headSha: HEAD, repo: REPO });
  assert.equal(without.ok, false);
  assert.deepEqual(without.checks.filter((c) => !c.ok).map((c) => c.name), ["Sign-off: Reviewer (every pull request)"]);
  const result = evaluate({ body: filled("Process"), files, comments: [signoff("Reviewer")], headSha: HEAD, repo: REPO });
  assert.equal(result.ok, true);
  assert.deepEqual(result.labels, { add: [], remove: ["needs-ui-qa", "needs-backend-qa"] });
  assert.match(result.notes.join("\n"), /changes the process gate/);
});

test("gate: Process can't stand in for an issue once product code changes", () => {
  const result = evaluate({ body: filled("Process"), files: ["packages/domain/src/engine.ts"], comments: [signoff("Reviewer"), signoff("Backend QA")], headSha: HEAD, repo: REPO });
  assert.equal(result.ok, false);
  assert.match(result.checks.find((c) => c.name === "Ticket links an issue").detail, /needs an issue/);
});

test("gate: the ticket must be a real issue, not a pull request or a missing number", () => {
  const files = ["docs/x.md"];
  const comments = [signoff("Reviewer")];
  const pr = evaluate({ body: filled("Closes #80"), files, comments, headSha: HEAD, repo: REPO, issues: { 80: { exists: true, pullRequest: true } } });
  assert.match(pr.checks.find((c) => c.name === "Ticket links an issue").detail, /pull request does not count/);
  const missing = evaluate({ body: filled("Closes #999"), files, comments, headSha: HEAD, repo: REPO, issues: { 999: { exists: false } } });
  assert.equal(missing.ok, false);
  const none = evaluate({ body: filled("the sign-up one"), files, comments, headSha: HEAD, repo: REPO });
  assert.match(none.checks.find((c) => c.name === "Ticket links an issue").detail, /#N/);
  assert.equal(evaluate({ body: filled(), files, comments, headSha: HEAD, repo: REPO, issues: issue41 }).ok, true);
});

test("gate: a UI and backend change needs all three sign-offs on the current head", () => {
  const files = ["apps/events/app/join/[id]/page.tsx", "packages/db/supabase/migrations/0010_unregister.sql"];
  const base = { body: filled(), files, headSha: HEAD, repo: REPO, issues: issue41 };
  const partial = evaluate({ ...base, comments: [signoff("Reviewer"), signoff("UI QA", "approved", OLD), signoff("Backend QA")] });
  assert.equal(partial.ok, false);
  assert.match(partial.checks.find((c) => c.name.startsWith("Sign-off: UI QA")).detail, /older commit/);
  assert.deepEqual(partial.labels, { add: ["needs-ui-qa", "needs-backend-qa"], remove: [] });
  const all = evaluate({ ...base, comments: [signoff("Reviewer"), signoff("UI QA"), signoff("Backend QA")] });
  assert.equal(all.ok, true);
});

test("gate: changes requested blocks until a newer approval for the same head", () => {
  const base = { body: filled(), files: ["README.md"], headSha: HEAD, repo: REPO, issues: issue41 };
  assert.equal(evaluate({ ...base, comments: [signoff("Reviewer"), signoff("Reviewer", "changes requested")] }).ok, false);
  assert.equal(evaluate({ ...base, comments: [signoff("Reviewer", "changes requested"), signoff("Reviewer")] }).ok, true);
});

test("gate: a malformed sign-off is reported, not silently counted", () => {
  const result = evaluate({ body: filled(), files: ["README.md"], comments: [comment("Sign-off: Reviewer: approved\nLooks good")], headSha: HEAD, repo: REPO, issues: issue41 });
  assert.equal(result.ok, false);
  assert.match(result.notes.join("\n"), /looks like a sign-off was ignored.*Head/);
  assert.match(summary(result, HEAD), /\*\*FAIL\*\*/);
});
