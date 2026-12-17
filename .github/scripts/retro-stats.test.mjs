import assert from "node:assert/strict";
import test from "node:test";
import { BOT, parseLessons, report, sample, weekStats } from "./retro-stats.mjs";

const SHA = "a".repeat(40);
const since = "2026-12-07T00:00:00Z";
const signoff = (role, verdict, extra = "") => `Sign-off: ${role}: ${verdict}\nHead: ${SHA}\nChecked the journey.${extra}`;
const comment = (body, { login = "sxnmit", at = "2026-12-10T00:00:00Z", edited } = {}) => ({
  body,
  created_at: at,
  updated_at: edited ?? at,
  html_url: `https://github.com/o/r/pull/1#c${Math.random()}`,
  user: { login },
});

test("parseLessons reads known roles in any case and ignores the rest", () => {
  const text = "Sign-off: UI QA: approved\nLesson (ui qa): open the link in a private window\nLesson (Designer): not a role\nlesson(Reviewer):   read the issue first  ";
  assert.deepEqual(parseLessons(text), [
    { role: "UI QA", text: "open the link in a private window" },
    { role: "Reviewer", text: "read the issue first" },
  ]);
  assert.deepEqual(parseLessons("Lesson (PM):   "), []);
});

test("weekStats counts sign-offs per role, automated versus session, and ignores old ones", () => {
  const stats = weekStats({
    since,
    pulls: [
      { number: 1, title: "a", merged_at: "2026-12-09T00:00:00Z" },
      { number: 2, title: "b", merged_at: null },
    ],
    comments: {
      1: [
        comment(signoff("Reviewer", "changes requested")),
        comment(signoff("Reviewer", "approved", "\nLesson (Reviewer): check toPublic"), { login: BOT }),
        comment(signoff("UI QA", "approved"), { at: "2026-12-01T00:00:00Z" }),
        comment("Sign-off: Reviewer approved"), // malformed: not counted
      ],
      2: [comment(signoff("Backend QA", "approved"), { edited: "2026-12-11T00:00:00Z" })],
    },
    defects: [],
  });
  assert.equal(stats.merged, 1);
  assert.deepEqual(stats.roles.Reviewer, { signoffs: 2, changesRequested: 1, automated: 1, session: 1, edited: 0 });
  assert.equal(stats.roles["UI QA"].signoffs, 0);
  assert.equal(stats.roles["Backend QA"].edited, 1);
  assert.deepEqual(stats.lessons.map((l) => [l.role, l.pr]), [["Reviewer", 1]]);
});

test("weekStats attributes defects by missed-by label and counts the unlabelled", () => {
  const defect = (number, labels, at = "2026-12-10T00:00:00Z") => ({ number, title: `d${number}`, created_at: at, html_url: `u${number}`, labels: labels.map((name) => ({ name })) });
  const stats = weekStats({
    since,
    pulls: [],
    comments: {},
    defects: [defect(10, ["defect", "severity:high", "missed-by:ui-qa", "missed-by:pm"]), defect(11, ["defect"]), defect(12, ["defect", "missed-by:reviewer"], "2026-11-01T00:00:00Z")],
  });
  assert.equal(stats.defects.length, 2);
  assert.equal(stats.missed["UI QA"], 1);
  assert.equal(stats.missed.PM, 1);
  assert.equal(stats.missed.Reviewer, 0);
  assert.equal(stats.unattributed, 1);
  assert.equal(stats.defects[0].severity, "high");
  assert.equal(stats.defects[1].severity, "unset");
});

test("sample takes roles in turn, newest pull request first", () => {
  const a = (role, pr) => ({ role, pr, head: SHA, url: `${role}${pr}`, by: "session" });
  const picked = sample([a("Reviewer", 1), a("Reviewer", 5), a("Reviewer", 3), a("UI QA", 2), a("Backend QA", 4)], 4);
  assert.deepEqual(picked.map((p) => `${p.role}#${p.pr}`), ["Reviewer#5", "Backend QA#4", "UI QA#2", "Reviewer#3"]);
  assert.deepEqual(sample([], 5), []);
});

test("report has one row per role and says None when empty", () => {
  const stats = weekStats({ since, pulls: [], comments: {}, defects: [] });
  const md = report(stats);
  for (const role of ["Reviewer", "UI QA", "Backend QA", "PM", "Engineer", "Coordinator"]) assert.match(md, new RegExp(`\\| ${role} \\|`));
  assert.match(md, /## Defects\n\nNone\./);
});
