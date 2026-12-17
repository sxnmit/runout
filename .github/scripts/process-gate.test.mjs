import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  REQUIRED_SECTIONS,
  MAX_LISTED_FILES,
  annotation,
  classify,
  classifyFile,
  currentSignoffs,
  evaluate,
  findIssueRefs,
  isPlaceholder,
  isSignoffComment,
  issueFromResponse,
  parseSections,
  parseSignoff,
  pickRun,
  safeName,
  signerOf,
  summary,
  localGateProblem,
  statusFromGhError,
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
    "## Local gate",
    `Sign-off: Local gate: passed\nHead: ${HEAD}\nGate tests: ok, 92/92 pass`,
    "## Browser proof",
    "No UI change.",
    "## Sign-offs",
    "<!-- comments -->",
    "<!-- screenshots:start -->",
    "<!-- screenshots:end -->",
  ].join("\n");

let id = 0;
const comment = (body, extra = {}) => {
  const at = `2026-12-13T10:${String(++id).padStart(2, "0")}:00Z`;
  return { id, body, author_association: "OWNER", created_at: at, updated_at: at, html_url: `https://github.com/${REPO}/pull/1#issuecomment-${id}`, ...extra };
};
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
    assert.equal(isPlaceholder(text, "How"), true, JSON.stringify(text));
  }
  for (const text of ["Closes #4", "Players could not unregister.", "<!-- x --> Real text", "None of the screens change."]) {
    assert.equal(isPlaceholder(text, "After"), false, JSON.stringify(text));
  }
});

test('"None" is an answer only under Decisions and assumptions', () => {
  assert.equal(isPlaceholder("None", "Decisions and assumptions"), false);
  assert.equal(isPlaceholder("none.", "Decisions and assumptions"), false);
  for (const section of ["Ticket", "Before", "After", "How", "Test evidence"]) {
    assert.equal(isPlaceholder("None", section), true, section);
  }
  const body = filled().replace("- engine.test.ts: cancel rules", "None");
  const result = evaluate({ body, files: ["docs/x.md"], comments: [signoff("Reviewer")], headSha: HEAD, repo: REPO, issues: issue41 });
  assert.deepEqual(result.checks.filter((c) => !c.ok).map((c) => c.name), ['Section "Test evidence"']);
});

test("sections: template headings match without case or a trailing colon", () => {
  const s = parseSections("## ticket\n#3\n## Before:\nA\n##   decisions AND assumptions :\nNone\n## Notes\nx");
  assert.deepEqual([...s.keys()], ["Ticket", "Before", "Decisions and assumptions", "Notes"]);
  const body = filled().replace("## Before", "## before:").replace("## Test evidence", "## Test Evidence");
  assert.equal(evaluate({ body, files: ["docs/x.md"], comments: [signoff("Reviewer")], headSha: HEAD, repo: REPO, issues: issue41 }).ok, true);
  // A paragraph that only starts with "Before:" is not a heading.
  assert.equal(parseSections("## Ticket\n#3\nBefore: x").has("Before"), false);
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

const kind = (f) => {
  const c = classifyFile(f);
  return c.rule === "test" || c.rule === "exempt" ? c.rule : [c.ui && "ui", c.backend && "backend"].filter(Boolean).join("+");
};

test("classify: which sign-offs each kind of file calls for", () => {
  const expected = {
    // Screens
    "apps/events/app/live/[id]/page.tsx": "ui",
    "apps/events/app/test/page.tsx": "ui", // a route named test is a screen, not a test
    "apps/venue/components/floor.tsx": "ui",
    "apps/events/public/sw.js": "ui",
    "apps/mobile/App.tsx": "ui",
    "apps/mobile/index.ts": "ui",
    "packages/ui/src/button.tsx": "ui",
    "apps/events/app/globals.css": "ui",
    // Data, API, MCP, rules, monitoring
    "packages/db/supabase/migrations/0010_x.sql": "backend",
    "packages/api/src/signup.ts": "backend",
    "packages/mcp/src/server.ts": "backend",
    "packages/domain/src/engine.ts": "backend",
    "apps/events/app/api/cron/route.ts": "backend",
    "apps/events/app/feed/route.ts": "backend",
    "apps/events/instrumentation.ts": "backend",
    "apps/events/sentry.shared.ts": "backend",
    // Shared by every screen and every server call
    "apps/events/lib/store.ts": "ui+backend",
    "apps/events/lib/signup-api.ts": "ui+backend",
    "apps/mobile/lib/public-event.ts": "ui+backend",
    "package.json": "ui+backend",
    "apps/events/package.json": "ui+backend",
    "packages/domain/package.json": "ui+backend",
    "package-lock.json": "ui+backend",
    "turbo.json": "ui+backend",
    "apps/events/next.config.ts": "ui+backend",
    "apps/venue/middleware.ts": "ui+backend",
    "apps/events/proxy.ts": "ui+backend",
    "apps/mobile/app.json": "ui+backend",
    "apps/events/vercel.json": "ui+backend", // deploy config that can change headers, redirects and rewrites
    "apps/events/app/actions.ts": "ui+backend", // server actions: a screen calls them, the server runs them
    "apps/events/app/director/[id]/actions.ts": "ui+backend",
    "apps/venue/app/(staff)/floor/actions.tsx": "ui+backend",
    // Fails closed: nothing names these, so both
    "packages/payments/src/index.ts": "ui+backend",
    "apps/events/scripts/seed.ts": "ui+backend",
    "vercel.json": "ui+backend",
    // Tests at a package root, or by suffix
    "apps/events/e2e/screens.spec.ts": "test",
    "apps/events/e2e/fake-db.ts": "test",
    "packages/db/tests/db.test.ts": "test",
    "apps/mobile/tests/live.test.ts": "test",
    "apps/events/playwright.config.ts": "test",
    "packages/domain/src/engine.test.ts": "test",
    // No behaviour
    "docs/process/workflow.md": "exempt",
    "AGENTS.md": "exempt",
    "apps/events/README.md": "exempt",
    ".github/workflows/ci.yml": "exempt",
    ".github/scripts/process-gate.mjs": "exempt",
    ".gitignore": "exempt",
    "apps/events/.env.example": "exempt",
    "apps/events/eslint.config.mjs": "exempt",
    "packages/api/tsconfig.json": "exempt",
    "apps/events/scripts/vercel-ignore.sh": "exempt", // decides whether a deployment builds, not what it does
  };
  for (const [file, want] of Object.entries(expected)) assert.equal(kind(file), want, file);
  // A test folder deeper than the package root is not a test folder.
  assert.equal(classifyFile("apps/events/app/tests/page.tsx").rule, "matched");
  assert.equal(classifyFile("packages/payments/src/index.ts").rule, "unclassified");
});

test("classify: every tracked file falls under a rule, so a new folder can't slip through unnoticed", () => {
  const files = execFileSync("git", ["ls-files"], { cwd: new URL("../..", import.meta.url), encoding: "utf8" }).split("\n").filter(Boolean);
  assert.ok(files.some((f) => f.startsWith("apps/")) && files.some((f) => f.startsWith("packages/")), "git ls-files found the repo");
  const unclassified = files.filter((f) => classifyFile(f).rule === "unclassified");
  assert.deepEqual(unclassified, [], "add a path rule in process-gate.mjs for these files");
  // Every file under apps/ and packages/ either needs QA or is a test or non-behavioural config.
  for (const f of files.filter((f) => /^(apps|packages)\//.test(f))) {
    const c = classifyFile(f);
    assert.ok(c.ui || c.backend || c.rule === "test" || c.rule === "exempt", f);
  }
});

test("classify: what a whole pull request calls for", () => {
  assert.deepEqual(classify(["docs/process/workflow.md", "AGENTS.md", ".github/workflows/ci.yml"]), { ui: false, backend: false, product: false, gate: false, unclassified: [] });
  assert.deepEqual(classify(["apps/events/app/api/cron/route.ts"]), { ui: false, backend: true, product: true, gate: false, unclassified: [] });
  // Tests alone change no behaviour, but they are still product code for the Ticket rule.
  assert.deepEqual(classify(["apps/events/e2e/screens.spec.ts", "packages/db/tests/db.test.ts"]), { ui: false, backend: false, product: true, gate: false, unclassified: [] });
  // A dependency bump outside apps/ and packages/ is product code that needs both QA roles.
  assert.deepEqual(classify(["package.json", "package-lock.json"]), { ui: true, backend: true, product: true, gate: false, unclassified: [] });
  assert.deepEqual(classify(["packages/payments/src/index.ts"]).unclassified, ["packages/payments/src/index.ts"]);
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

test("sign-off format: Lesson and Role lines may close it in either order, but don't count as what was checked", () => {
  const lessonThenRole = parseSignoff(`Sign-off: Reviewer: approved\nHead: ${HEAD}\nRead the diff.\nLesson (Reviewer): read the issue first, #41.\nRole: Reviewer`);
  assert.equal(lessonThenRole.role, "Reviewer");
  assert.equal(lessonThenRole.error, undefined);
  const roleThenLesson = parseSignoff(`Sign-off: UI QA: changes requested\nHead: ${HEAD}\nWalked it at 390.\nRole: UI QA\nLesson (UI QA): open the link in a private window.`);
  assert.equal(roleThenLesson.verdict, "changes requested");
  assert.equal(roleThenLesson.error, undefined);
  // Only a Role line and a Lesson line: nothing says what was checked.
  assert.match(parseSignoff(`Sign-off: Reviewer: approved\nHead: ${HEAD}\nLesson (Reviewer): x\nRole: Reviewer`).error, /at least one line/);
  // The Role line must be the signing role: an Engineer can't sign as Reviewer.
  assert.match(parseSignoff(`Sign-off: Reviewer: approved\nHead: ${HEAD}\nLooks right.\nRole: Engineer`).error, /Engineer never signs/);
  assert.match(parseSignoff(`Sign-off: Backend QA: approved\nHead: ${HEAD}\nRan it.\nrole: ui qa`).error, /doesn't match "Sign-off: Backend QA"/);
  assert.equal(parseSignoff(`Sign-off: Backend QA: approved\nHead: ${HEAD}\nRan it.\nrole: backend  qa`).error, undefined);
});

const bot = (login = "claude[bot]", type = "Bot", association = "NONE") => ({ user: { login, type }, author_association: association });
const botSignoff = (role, verdict = "approved", who = bot()) =>
  comment(`Sign-off: ${role}: ${verdict}\nHead: ${HEAD}\nRead the diff.\nAutomated ${role} (${who.user.login}), run: https://github.com/${REPO}/actions/runs/1`, who);

test("signers: only people with a stake; bots never count", () => {
  assert.equal(signerOf({ user: { login: "sxnmit", type: "User" }, author_association: "OWNER" }), "person");
  assert.equal(signerOf({ user: { login: "someone", type: "User" }, author_association: "NONE" }), null);
  // The automated roles' bots, any other bot, and look-alikes: none signs, whatever association GitHub gives it.
  for (const who of [
    bot("claude[bot]"),
    bot("claude[bot]", "Bot", "MEMBER"),
    bot("github-actions[bot]"),
    bot("github-actions[bot]", "Bot", "MEMBER"),
    bot("vercel[bot]", "Bot", "OWNER"),
    bot("claude-bot", "Bot", "COLLABORATOR"),
    bot("claude[bot] "),
    bot("Claude[bot]"),
    bot("c1aude[bot]"),
    bot("claude[bot]", "User", "NONE"),
    bot("claude[bot]", "User", "COLLABORATOR"),
    bot("claude-code[bot]"),
  ]) {
    assert.equal(signerOf(who), null, JSON.stringify(who));
  }
});

test("gate: claude[bot] and github-actions[bot] sign-offs are ignored, and the summary says so", () => {
  const files = ["apps/events/app/join/[id]/page.tsx", "packages/db/supabase/migrations/0010_unregister.sql"];
  const base = { body: filled(), files, headSha: HEAD, repo: REPO, issues: issue41 };
  const claude = bot("claude[bot]", "Bot", "MEMBER");
  const actions = bot("github-actions[bot]", "Bot", "MEMBER");
  // The shape #142's workflows post: claude[bot] for Reviewer and UI QA, github-actions[bot] for Backend QA.
  const automated = evaluate({ ...base, comments: [botSignoff("Reviewer", "approved", claude), botSignoff("UI QA", "approved", claude), botSignoff("Backend QA", "approved", actions)] });
  assert.equal(automated.ok, false);
  assert.deepEqual(automated.checks.filter((c) => !c.ok).map((c) => c.name.split(" (")[0]), ["Sign-off: Reviewer", "Sign-off: UI QA", "Sign-off: Backend QA"]);
  assert.match(automated.notes.join("\n"), /bot `claude\[bot\]` was ignored: automated sign-offs are advisory/);
  assert.match(automated.notes.join("\n"), /bot `github-actions\[bot\]` was ignored: automated sign-offs are advisory/);
  // One bot can't stand in for every role either (the cross-role case the Reviewer found).
  assert.equal(evaluate({ ...base, comments: ["Reviewer", "UI QA", "Backend QA"].map((r) => botSignoff(r, "approved", claude)) }).ok, false);
  // Session sign-offs pass with or without bot comments around them.
  const people = [signoff("Reviewer"), signoff("UI QA"), signoff("Backend QA")];
  assert.equal(evaluate({ ...base, comments: people }).ok, true);
  assert.equal(evaluate({ ...base, comments: [...people, botSignoff("Reviewer", "approved", claude)] }).ok, true);
  // A bot's "changes requested" doesn't take a person's approval back: it is advisory, read by people.
  assert.equal(evaluate({ ...base, comments: [...people, botSignoff("Reviewer", "changes requested", claude)] }).ok, true);
  // currentSignoffs keeps them apart.
  const { latest, refused } = currentSignoffs([botSignoff("Reviewer", "approved", claude), botSignoff("Backend QA", "approved", actions)], HEAD);
  assert.deepEqual(latest, {});
  assert.deepEqual(refused.map((r) => r.login), ["claude[bot]", "github-actions[bot]"]);
});

test("gate: a look-alike login or any other bot never signs off, and the summary says so", () => {
  const base = { body: filled(), files: ["docs/x.md"], headSha: HEAD, repo: REPO, issues: issue41 };
  for (const who of [bot("claude-bot", "User"), bot("claude[bot]", "User", "NONE"), bot("claude[bot]", "User", "COLLABORATOR"), bot("c1aude[bot]"), bot("vercel[bot]", "Bot", "OWNER")]) {
    assert.equal(evaluate({ ...base, comments: [botSignoff("Reviewer", "approved", who)] }).ok, false, JSON.stringify(who));
  }
  // A human-looking login carrying [bot] is refused and named, even with a trusted association.
  const lookalike = evaluate({ ...base, comments: [botSignoff("Reviewer", "approved", bot("claude[bot]", "User", "COLLABORATOR"))] });
  assert.match(lookalike.notes.join("\n"), /bot `claude\[bot\]` was ignored/);
});

test("gate: nobody signs off as Engineer, and a Role line must match", () => {
  const base = { body: filled(), files: ["docs/x.md"], headSha: HEAD, repo: REPO, issues: issue41 };
  const asEngineer = evaluate({ ...base, comments: [comment(`Sign-off: Engineer: approved\nHead: ${HEAD}\nBuilt it.`)] });
  assert.equal(asEngineer.ok, false);
  assert.match(asEngineer.notes.join("\n"), /unknown role "Engineer"/);
  const roleLine = evaluate({ ...base, comments: [comment(`Sign-off: Reviewer: approved\nHead: ${HEAD}\nBuilt it.\nRole: Engineer`)] });
  assert.equal(roleLine.ok, false);
  assert.match(roleLine.notes.join("\n"), /Engineer never signs/);
});

test("gate: fails when GitHub lists fewer files than the pull request changes", () => {
  assert.equal(MAX_LISTED_FILES, 3000);
  const base = { body: filled(), headSha: HEAD, repo: REPO, issues: issue41, comments: [signoff("Reviewer")] };
  const listed = Array.from({ length: MAX_LISTED_FILES }, (_, i) => `docs/f${i}.md`);
  // Every listed file is docs, but file 3001 could be a migration: refuse rather than guess.
  const cut = evaluate({ ...base, files: listed, changedFiles: MAX_LISTED_FILES + 1 });
  assert.equal(cut.ok, false);
  const check = cut.checks.find((c) => c.name === "Changed files listed");
  assert.equal(check.ok, false);
  assert.match(check.detail, /changes 3001 files but GitHub listed only 3000 .*split the pull request/);
  // A full list, or no count given (tests, old callers), adds no check.
  assert.equal(evaluate({ ...base, files: listed, changedFiles: MAX_LISTED_FILES }).ok, true);
  assert.equal(evaluate({ ...base, files: ["docs/x.md"] }).checks.some((c) => c.name === "Changed files listed"), false);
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

test("gate: an edited sign-off doesn't count, even if it now names the head", () => {
  const edited = signoff("Reviewer");
  edited.updated_at = "2026-12-13T11:59:00Z";
  const result = evaluate({ body: filled(), files: ["docs/x.md"], comments: [edited], headSha: HEAD, repo: REPO, issues: issue41 });
  assert.equal(result.ok, false);
  assert.match(result.checks.find((c) => c.name.startsWith("Sign-off: Reviewer")).detail, /edited/);
  assert.match(result.notes.join("\n"), /edited sign-off was ignored/);
  // A fresh sign-off after it counts.
  assert.equal(evaluate({ body: filled(), files: ["docs/x.md"], comments: [edited, signoff("Reviewer")], headSha: HEAD, repo: REPO, issues: issue41 }).ok, true);
});

test("gate: editing a changes-requested sign-off doesn't bring back the approval before it", () => {
  const base = { body: filled(), files: ["docs/x.md"], headSha: HEAD, repo: REPO, issues: issue41 };
  const approve = signoff("Reviewer");
  const blocked = signoff("Reviewer", "changes requested");
  blocked.updated_at = "2026-12-13T11:59:00Z"; // a typo fix or more detail, after it was posted
  const result = evaluate({ ...base, comments: [approve, blocked] });
  assert.equal(result.ok, false);
  const check = result.checks.find((c) => c.name.startsWith("Sign-off: Reviewer"));
  assert.match(check.detail, /edited/);
  assert.match(check.detail, new RegExp(blocked.html_url.replace(/[.?]/g, "\\$&")));
  assert.equal(currentSignoffs([approve, blocked], HEAD).latest.Reviewer.verdict, "edited");
  // An edited approval blocks the same way, whatever came before it.
  const firstApproval = signoff("Reviewer");
  const editedApproval = signoff("Reviewer");
  editedApproval.updated_at = "2026-12-13T11:59:00Z";
  assert.equal(evaluate({ ...base, comments: [firstApproval, editedApproval] }).ok, false);
  // A fresh sign-off after the edited one decides, either way.
  assert.equal(evaluate({ ...base, comments: [approve, blocked, signoff("Reviewer")] }).ok, true);
  assert.equal(evaluate({ ...base, comments: [approve, blocked, signoff("Reviewer", "changes requested")] }).ok, false);
  // An edit to an older comment doesn't undo a newer, unedited sign-off.
  const oldEdited = signoff("Reviewer", "changes requested");
  oldEdited.updated_at = "2026-12-13T11:59:00Z";
  assert.equal(evaluate({ ...base, comments: [oldEdited, signoff("Reviewer")] }).ok, true);
  // It blocks only its own role.
  const both = { ...base, files: ["packages/domain/src/engine.ts"] };
  const earlier = [signoff("Reviewer"), signoff("Backend QA")];
  const qaEdited = signoff("Backend QA", "changes requested");
  qaEdited.updated_at = "2026-12-13T11:59:00Z";
  const r = evaluate({ ...both, comments: [...earlier, qaEdited] });
  assert.deepEqual(r.checks.filter((c) => !c.ok).map((c) => c.name), ["Sign-off: Backend QA (data, API, MCP, rules or shared files changed)"]);
});

test("ticket lookup: a 403 or an outage is a clear gate failure, never a pass or a crash", () => {
  assert.deepEqual(issueFromResponse({ status: 200, data: { number: 41 } }), { exists: true, pullRequest: false });
  assert.deepEqual(issueFromResponse({ status: 200, data: { number: 80, pull_request: {} } }), { exists: true, pullRequest: true });
  assert.deepEqual(issueFromResponse({ status: 404, data: null }), { exists: false, pullRequest: false });
  assert.deepEqual(issueFromResponse({ status: 403, data: null }), { exists: false, pullRequest: false, unreadable: "HTTP 403" });
  assert.equal(issueFromResponse({ status: 502, data: null }).unreadable, "HTTP 502");
  assert.equal(issueFromResponse({ status: 0, data: null }).unreadable, "no answer from GitHub");

  const base = { body: filled("Closes #41"), files: ["docs/x.md"], comments: [signoff("Reviewer")], headSha: HEAD, repo: REPO };
  const denied = evaluate({ ...base, issues: { 41: issueFromResponse({ status: 403 }) } });
  assert.equal(denied.ok, false);
  const ticket = denied.checks.find((c) => c.name === "Ticket links an issue");
  assert.equal(ticket.ok, false);
  assert.match(ticket.detail, /couldn't read #41 \(HTTP 403\)/);
  assert.match(ticket.detail, /issues: read/);
  const missing = evaluate({ ...base, issues: { 41: issueFromResponse({ status: 404 }) } });
  assert.match(missing.checks.find((c) => c.name === "Ticket links an issue").detail, /#41 is not an open or closed issue/);
  // One readable real issue is enough, even if another number couldn't be read.
  const mixed = evaluate({ ...base, body: filled("Closes #41, see #42"), issues: { 41: { exists: true, pullRequest: false }, 42: issueFromResponse({ status: 403 }) } });
  assert.equal(mixed.ok, true);
});

test("summary: a crafted file name can't inject a workflow command", () => {
  const evil = "packages/x/a\n::set-output name=x::y\r\n::error::`b`%0A.ts";
  const result = evaluate({ body: filled(), files: [evil], comments: [signoff("Reviewer")], headSha: HEAD, repo: REPO, issues: issue41 });
  const text = summary(result, HEAD);
  for (const line of text.split(/\r?\n/)) assert.ok(!line.trimStart().startsWith("::"), JSON.stringify(line));
  assert.ok(!text.includes("::"), "no :: left anywhere");
  assert.match(text, /`packages\/x\/a%0A%3A%3Aset-output name=x%3A%3Ay%0D%0A%3A%3Aerror%3A%3A%60b%60%250A\.ts`/);
  assert.equal(safeName("packages/payments/src/index.ts"), "`packages/payments/src/index.ts`");
});

test("gate: a dependency or unclassified change needs an issue and both QA roles", () => {
  const all3 = [signoff("Reviewer"), signoff("UI QA"), signoff("Backend QA")];
  const deps = evaluate({ body: filled("Process"), files: ["package.json", "package-lock.json"], comments: all3, headSha: HEAD, repo: REPO });
  assert.equal(deps.checks.find((c) => c.name === "Ticket links an issue").ok, false);
  assert.deepEqual(deps.labels, { add: ["needs-ui-qa", "needs-backend-qa"], remove: [] });
  const fresh = evaluate({ body: filled(), files: ["packages/payments/src/index.ts"], comments: [signoff("Reviewer")], headSha: HEAD, repo: REPO, issues: issue41 });
  assert.deepEqual(fresh.checks.filter((c) => !c.ok).map((c) => c.name), ["Sign-off: UI QA (user-facing or shared files changed)", "Sign-off: Backend QA (data, API, MCP, rules or shared files changed)"]);
  assert.match(fresh.notes.join("\n"), /No path rule covers `packages\/payments\/src\/index\.ts`/);
});

test("annotations: titles escape colons and commas, messages escape newlines", () => {
  assert.equal(annotation("Sign-off: UI QA (a, b)", "line 1\nline 2 at 100%"), "::error title=Sign-off%3A UI QA (a%2C b)::line 1%0Aline 2 at 100%25");
});

test("re-run trigger: only a comment the parser reads as a sign-off, in any case", () => {
  assert.equal(isSignoffComment(`sign-off: reviewer: approved\nHead: ${HEAD}\nx`), true);
  assert.equal(isSignoffComment("Signoff: UI QA: approved"), true, "malformed still re-runs, so the gate can report it");
  assert.equal(isSignoffComment("Waiting on the sign-off from UI QA."), false);
  assert.equal(isSignoffComment(undefined), false);
});

test("re-run: picks the newest gate run for this pull request", () => {
  const runs = [
    { id: 1, run_number: 10, head_sha: "c".repeat(40), pull_requests: [{ number: 7 }] },
    { id: 2, run_number: 12, head_sha: "c".repeat(40), pull_requests: [{ number: 8 }] },
    { id: 3, run_number: 11, head_sha: "c".repeat(40), pull_requests: [{ number: 7 }] },
    { id: 4, run_number: 13, head_sha: HEAD, pull_requests: [] },
  ];
  assert.equal(pickRun(runs, 7, OLD).id, 3);
  assert.equal(pickRun(runs, 9, HEAD).id, 4);
  assert.equal(pickRun(runs, 9, OLD), undefined);
});

test("local gate: the block must be a pass on the exact head, except into main", () => {
  assert.equal(localGateProblem(`Sign-off: Local gate: passed\nHead: ${HEAD}`, HEAD), null);
  assert.match(localGateProblem(`Sign-off: Local gate: passed\nHead: ${"b".repeat(40)}`, HEAD), /ran on bbbbbbb, but the head is aaaaaaa/);
  assert.match(localGateProblem(`Sign-off: Local gate: failed\nHead: ${HEAD}`, HEAD), /failed on this head/);
  assert.match(localGateProblem("Ran it locally, all green.", HEAD), /paste the block/);
  assert.match(localGateProblem("Sign-off: Local gate: passed", HEAD), /Head:/);
  const stale = filled().replace(`Head: ${HEAD}`, `Head: ${"c".repeat(40)}`);
  const args = { files: ["docs/x.md"], comments: [signoff("Reviewer")], headSha: HEAD, repo: REPO, issues: issue41 };
  const result = evaluate({ body: stale, ...args });
  assert.deepEqual(result.checks.filter((c) => !c.ok).map((c) => c.name), ["Local gate passed on the head"]);
  assert.equal(evaluate({ body: stale, ...args, base: "main" }).ok, true, "Actions checks pull requests into main");
  assert.equal(evaluate({ body: filled(), ...args }).ok, true);
  const empty = filled().replace("No UI change.", "<!-- screenshots -->");
  assert.deepEqual(evaluate({ body: empty, ...args }).checks.filter((c) => !c.ok).map((c) => c.name), ['Section "Browser proof"']);
});

test("statusFromGhError reads the status gh prints for a failed call, and 0 when it gives none", () => {
  assert.equal(statusFromGhError("gh: Not Found (HTTP 404)"), 404);
  assert.equal(statusFromGhError("gh: Resource not accessible by integration (HTTP 403)\n"), 403);
  assert.equal(statusFromGhError("error connecting to api.github.com"), 0);
  assert.equal(statusFromGhError(undefined), 0);
  // An issue the gh call couldn't read is a failed check, not "no such issue".
  assert.equal(issueFromResponse({ status: statusFromGhError("connection reset"), data: null }).unreadable, "no answer from GitHub");
});

test("the local gate's block is not read as a sign-off", () => {
  assert.equal(parseSignoff(`Sign-off: Local gate: passed\nHead: ${"a".repeat(40)}\nBuild: ok`), null);
  assert.equal(isSignoffComment("Sign-off: Local gate: failed"), false);
});
