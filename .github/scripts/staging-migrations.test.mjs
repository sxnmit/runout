import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import {
  DRIFT_SQL,
  ENSURE_SQL,
  LIVE_REF,
  READ_SQL,
  STAGING_REF,
  checkUrl,
  compareStatements,
  drift,
  driftSummary,
  isRerunOf,
  migrationStems,
  nextVersions,
  normaliseSql,
  plan,
  secretParts,
  stamp,
  summary,
  transactionControl,
  wrapperSql,
} from "./staging-migrations.mjs";

const pooler = (user, host = "aws-0-ca-central-1.pooler.supabase.com", extra = "") =>
  `postgresql://${user}:s3cret-pass@${host}:5432/postgres${extra}`;

// Staging's history as Supabase's apply_migration recorded it on Dec 14, before 0012.
const STAGING_ROWS = [
  { version: "20261210120000", name: "0001_tournaments" },
  { version: "20261210120100", name: "0002_signups" },
  { version: "20261210120200", name: "0002_signups" },
  { version: "20261210120300", name: "0003_save_rows" },
  { version: "20261213090000", name: "0004_matches_games" },
  { version: "20261213090100", name: "0005_venue" },
  { version: "20261213100000", name: "0001_tournaments_rerun_156" },
  { version: "20261213100100", name: "0002_signups_rerun_156" },
  { version: "20261214080000", name: "0006_venue_sessions" },
];
// After the lead applied 0012_server_role on Dec 14 ahead of its pull request (#189).
const STAGING_ROWS_0012 = [...STAGING_ROWS, { version: "20261214052500", name: "0012_server_role" }];
// The migrations the open pull requests carry: #79, #76, #80, #131, #137.
const OPEN_PR_FILES = ["0007_save_matches.sql", "0008_tournaments_grants.sql", "0009_team_signups.sql", "0010_event_lifecycle.sql", "0011_signup_codes.sql"];
const DEV_FILES = [
  "0001_tournaments.sql",
  "0002_signups.sql",
  "0003_save_rows.sql",
  "0004_matches_games.sql",
  "0005_venue.sql",
  "0006_venue_sessions.sql",
];

test("checkUrl: accepts staging through the session pooler and directly", () => {
  assert.deepEqual(checkUrl(pooler(`postgres.${STAGING_REF}`)), { ok: true });
  assert.deepEqual(checkUrl(pooler("postgres", `db.${STAGING_REF}.supabase.co`, "?sslmode=require")), { ok: true });
});

test("checkUrl: refuses anything that names live, wherever it appears", () => {
  for (const url of [
    pooler(`postgres.${LIVE_REF}`),
    pooler("postgres", `db.${LIVE_REF}.supabase.co`),
    pooler(`postgres.${STAGING_REF}`, undefined, `?options=${LIVE_REF}`),
    pooler(`postgres.${LIVE_REF.toUpperCase()}`),
  ]) {
    const r = checkUrl(url);
    assert.equal(r.ok, false, url);
    assert.match(r.reason, /live/);
  }
});

test("checkUrl: refuses a URL that doesn't name staging in its user or host", () => {
  assert.equal(checkUrl(pooler("postgres", "db.someotherproject.supabase.co")).ok, false);
  // The staging id only in the password or a parameter doesn't pick the staging database.
  assert.equal(checkUrl(`postgresql://postgres:${STAGING_REF}@db.other.supabase.co/postgres`).ok, false);
  assert.equal(checkUrl(pooler("postgres", "db.other.supabase.co", `?application_name=${STAGING_REF}`)).ok, false);
});

test("checkUrl: refuses empty, malformed, non-Postgres and weak-SSL URLs", () => {
  assert.equal(checkUrl("").ok, false);
  assert.equal(checkUrl(undefined).ok, false);
  assert.equal(checkUrl(`not a url ${STAGING_REF}`).ok, false);
  assert.equal(checkUrl(`mysql://postgres.${STAGING_REF}:x@host/db`).ok, false);
  assert.equal(checkUrl(pooler(`postgres.${STAGING_REF}`, undefined, "?sslmode=disable")).ok, false);
  assert.equal(checkUrl(pooler(`postgres.${STAGING_REF}`, undefined, "?sslmode=prefer")).ok, false);
});

test("checkUrl: refuses a percent-encoded live ref, in the host, the user or anywhere else", () => {
  const enc = (s) => [...s].map((ch) => `%${ch.charCodeAt(0).toString(16)}`).join("");
  for (const url of [
    pooler(`postgres.${STAGING_REF}`, `db.${enc(LIVE_REF)}.supabase.co`),
    pooler(`postgres.${enc(LIVE_REF)}`, `db.${STAGING_REF}.supabase.co`),
    pooler(`postgres.${STAGING_REF}`, undefined, `?options=${enc(LIVE_REF)}`),
    pooler(`postgres.${STAGING_REF}`, `db.${LIVE_REF.slice(0, 4)}%${LIVE_REF.charCodeAt(4).toString(16)}${LIVE_REF.slice(5)}.supabase.co`),
  ]) {
    const r = checkUrl(url);
    assert.equal(r.ok, false, url);
    assert.match(r.reason, /live/);
  }
  // Staging spelled with percent-encoding is still staging (libpq decodes it the same way).
  assert.deepEqual(checkUrl(pooler(`postgres.${enc(STAGING_REF)}`)), { ok: true });
  assert.equal(checkUrl(pooler(`postgres.${STAGING_REF}`, undefined, "?application_name=%zz")).ok, false, "broken encoding is refused");
});

test("checkUrl: refuses host, hostaddr, service and passfile parameters", () => {
  for (const extra of [
    "?host=db.other.supabase.co",
    "?hostaddr=10.0.0.1",
    "?service=prod",
    "?passfile=/tmp/pgpass",
    "?sslmode=require&HOST=db.other.supabase.co",
    "?h%6fst=db.other.supabase.co",
  ]) {
    const r = checkUrl(pooler(`postgres.${STAGING_REF}`, undefined, extra));
    assert.equal(r.ok, false, extra);
    assert.match(r.reason, /parameter/);
    assert.ok(!r.reason.includes("db.other") && !r.reason.includes("10.0.0.1") && !r.reason.includes("/tmp"), r.reason);
  }
  assert.deepEqual(checkUrl(pooler(`postgres.${STAGING_REF}`, undefined, "?sslmode=require&application_name=x")), { ok: true });
});

test("checkUrl: refuses a comma-separated list of hosts", () => {
  for (const host of [
    `db.${STAGING_REF}.supabase.co:5432,db.other.supabase.co:5432`,
    `db.other.supabase.co,db.${STAGING_REF}.supabase.co`,
    `db.${STAGING_REF}.supabase.co%2Cdb.other.supabase.co`,
  ]) {
    const r = checkUrl(pooler("postgres", host));
    assert.equal(r.ok, false, host);
    assert.match(r.reason, /more than one host/);
    assert.ok(!r.reason.includes("db.other"), r.reason);
  }
  // A comma in the password is not a host list.
  assert.deepEqual(checkUrl(`postgresql://postgres.${STAGING_REF}:a%2Cb@aws-0-ca-central-1.pooler.supabase.com:5432/postgres`), { ok: true });
});

test("checkUrl: a refusal never repeats the URL or its password", () => {
  const urls = [pooler(`postgres.${LIVE_REF}`), pooler("postgres", "db.other.supabase.co"), pooler(`postgres.${STAGING_REF}`, undefined, "?sslmode=disable")];
  for (const url of urls) {
    const { reason } = checkUrl(url);
    assert.ok(!reason.includes("s3cret-pass") && !reason.includes("pooler.supabase.com") && !reason.includes("db.other"), reason);
  }
});

test("secretParts: masks the password raw and decoded", () => {
  assert.deepEqual(secretParts(`postgresql://u:p%40ss-word@h/db`), ["p%40ss-word", "p@ss-word"]);
  assert.deepEqual(secretParts("not a url"), []);
});

test("migrationStems: orders files and refuses bad names and repeated numbers", () => {
  assert.deepEqual(migrationStems(["0002_b.sql", ".keep", "0001_a.sql"]), ["0001_a", "0002_b"]);
  assert.throws(() => migrationStems(["0001_A.sql"]), /named like/);
  assert.throws(() => migrationStems(["1_a.sql"]), /named like/);
  assert.throws(() => migrationStems(["0001_a.sql", "0001_b.sql"]), /used twice: 0001/);
});

test("migrationStems: the repo's own migration folder passes", () => {
  const files = readdirSync(new URL("../../packages/db/supabase/migrations/", import.meta.url));
  assert.ok(migrationStems(files).length > 0);
});

test("plan: dev on Dec 14 against staging's history applies nothing and lists the re-runs", () => {
  const r = plan(migrationStems(DEV_FILES), STAGING_ROWS);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.pending, []);
  assert.equal(r.applied.length, 6);
  assert.equal(r.highest, 6);
  assert.deepEqual(r.extra, ["0001_tournaments_rerun_156", "0002_signups_rerun_156"]);
  assert.deepEqual(r.reruns, ["0001_tournaments_rerun_156", "0002_signups_rerun_156"]);
  assert.deepEqual(r.ahead, []);
});

test("plan: 0012 recorded ahead of its pull request, no file on dev yet: nothing to apply, no error", () => {
  const r = plan(migrationStems(DEV_FILES), STAGING_ROWS_0012);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.pending, []);
  assert.equal(r.highest, 12);
  assert.deepEqual(r.ahead, ["0012_server_role"]);
  assert.deepEqual(r.reruns, ["0001_tournaments_rerun_156", "0002_signups_rerun_156"]);
});

test("plan: files numbered below staging's highest are applied, in number order (0007 to 0011 after 0012)", () => {
  const r = plan(migrationStems([...DEV_FILES, ...OPEN_PR_FILES.slice().reverse()]), STAGING_ROWS_0012);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.pending, ["0007_save_matches", "0008_tournaments_grants", "0009_team_signups", "0010_event_lifecycle", "0011_signup_codes"]);
  // One open pull request merging on its own is fine too.
  assert.deepEqual(plan(migrationStems([...DEV_FILES, "0010_event_lifecycle.sql"]), STAGING_ROWS_0012).pending, ["0010_event_lifecycle"]);
});

test("plan: once #189 merges, 0012's file is recognised by name and not re-applied", () => {
  const r = plan(migrationStems([...DEV_FILES, ...OPEN_PR_FILES, "0012_server_role.sql"]), STAGING_ROWS_0012);
  assert.deepEqual(r.errors, []);
  assert.equal(r.pending.includes("0012_server_role"), false);
  assert.ok(r.applied.includes("0012_server_role"));
  assert.deepEqual(r.ahead, []);
});

test("plan: a new file above the highest recorded number is pending, in order", () => {
  const r = plan(migrationStems([...DEV_FILES, "0008_team_signups.sql", "0007_save_match_rows.sql"]), STAGING_ROWS);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.pending, ["0007_save_match_rows", "0008_team_signups"]);
});

test("plan: re-runs are exactly <file>_rerun_<n>, never a clash", () => {
  assert.equal(isRerunOf("0001_tournaments_rerun_156", "0001_tournaments"), true);
  assert.equal(isRerunOf("0002_signups_rerun_1", "0002_signups"), true);
  assert.equal(isRerunOf("0001_tournaments", "0001_tournaments"), false);
  assert.equal(isRerunOf("0001_tournamentsx", "0001_tournaments"), false);
  assert.equal(isRerunOf("0001_tournaments_rerun_", "0001_tournaments"), false);
  assert.equal(isRerunOf("0001_tournaments_rerun_156_wip", "0001_tournaments"), false);
  assert.equal(isRerunOf("0001_tournaments_rerun_x", "0001_tournaments"), false);
  assert.equal(isRerunOf("0001_tournaments_v2", "0001_tournaments"), false);
  assert.equal(isRerunOf("0004_matches_games", "0004_matches"), false);
  assert.equal(isRerunOf(null, "0001_tournaments"), false);
  // Only the re-run is recorded: staging ran the file under that name, so it counts as applied
  // (not pending, not a clash) and is never run a second time.
  const r = plan(migrationStems(["0001_tournaments.sql"]), [{ version: "20261213100000", name: "0001_tournaments_rerun_156" }]);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.pending, []);
  assert.deepEqual(r.wouldApply, []);
  assert.deepEqual(r.applied, ["0001_tournaments"]);
  assert.deepEqual(r.reruns, ["0001_tournaments_rerun_156"]);
});

test("plan: a file renamed shorter after it was applied clashes and applies nothing (0004_matches_games recorded, file 0004_matches)", () => {
  const files = DEV_FILES.map((f) => (f === "0004_matches_games.sql" ? "0004_matches.sql" : f));
  const r = plan(migrationStems([...files, "0007_save_matches.sql"]), STAGING_ROWS);
  assert.deepEqual(r.pending, []);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0], /0004_matches is not recorded on staging, but staging already records migration number 0004 as `0004_matches_games`/);
  assert.deepEqual(r.reruns, ["0001_tournaments_rerun_156", "0002_signups_rerun_156"]);
});

test("plan: a hand-applied row that extends a new file's name clashes (0007_save_matches_wip recorded, file 0007_save)", () => {
  const rows = [...STAGING_ROWS, { version: "20261215000000", name: "0007_save_matches_wip" }];
  const r = plan(migrationStems([...DEV_FILES, "0007_save.sql"]), rows);
  assert.deepEqual(r.pending, []);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0], /0007_save is not recorded on staging, but staging already records migration number 0007 as `0007_save_matches_wip`/);
  assert.deepEqual(r.ahead, ["0007_save_matches_wip"]);
});

test("plan: a file whose number staging records under another name fails closed (renamed after applying)", () => {
  // e.g. 0004 renamed after it was applied: re-running the old SQL would be wrong.
  const files = DEV_FILES.map((f) => (f === "0004_matches_games.sql" ? "0004_matches_and_games.sql" : f));
  const r = plan(migrationStems(files), STAGING_ROWS);
  assert.deepEqual(r.pending, []);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0], /0004_matches_and_games is not recorded on staging, but staging already records migration number 0004 as `0004_matches_games`/);
});

test("plan: a clash with a migration applied by hand at the same number fails closed and applies nothing", () => {
  const rows = [...STAGING_ROWS_0012, { version: "20261215000000", name: "0007_from_an_unmerged_branch" }];
  const r = plan(migrationStems([...DEV_FILES, "0007_save_matches.sql", "0008_tournaments_grants.sql"]), rows);
  assert.deepEqual(r.pending, [], "nothing at all is applied while one file clashes");
  assert.deepEqual(r.wouldApply, ["0007_save_matches", "0008_tournaments_grants"]);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0], /0007_save_matches .*number 0007 as `0007_from_an_unmerged_branch`/);
});

test("plan: a clash with 0012 itself (a different 0012 file on dev) fails closed", () => {
  const r = plan(migrationStems([...DEV_FILES, "0012_other.sql"]), STAGING_ROWS_0012);
  assert.deepEqual(r.pending, []);
  assert.match(r.errors[0], /0012_other .*`0012_server_role`/);
});

test("plan: a row with no name fails closed", () => {
  const r = plan(migrationStems([...DEV_FILES, "0007_tabs.sql"]), [...STAGING_ROWS, { version: "20261215000000", name: null }]);
  assert.deepEqual(r.pending, []);
  assert.match(r.errors[0], /no name/);
});

test("plan: an empty history applies every file from the start", () => {
  const r = plan(migrationStems(DEV_FILES), []);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.pending, migrationStems(DEV_FILES));
});

test("transactionControl: finds top-level transaction statements, not function bodies, strings or comments", () => {
  assert.deepEqual(transactionControl("begin;\ncreate table t (x int);\ncommit;\n"), ["begin", "commit"]);
  assert.deepEqual(transactionControl("create table t (x int);\nROLLBACK;"), ["rollback"]);
  assert.deepEqual(transactionControl("Start  Transaction isolation level serializable;\nselect 1;\nend;"), ["start transaction", "end"]);
  assert.deepEqual(transactionControl("-- header\nbegin work;\nselect 1;\nabort;"), ["begin", "abort"]);
  assert.deepEqual(transactionControl("/* note */ commit"), ["commit"]);
  // Inside dollar-quoted bodies, strings, identifiers and comments it is fine.
  const fine = [
    "create function f() returns void language plpgsql as $$\nbegin\n  perform 1;\nend;\n$$;",
    "do $body$ begin raise notice 'x'; end $body$;",
    "select 'begin; commit;';",
    'create table "commit" (x int);',
    "-- begin;\n/* commit; */\nselect 1;",
    "create table t (x int, beginning text, ended boolean);",
    "select case when true then 1 else 0 end;",
  ];
  for (const sql of fine) assert.deepEqual(transactionControl(sql), [], sql);
});

test("transactionControl: no migration file in the repo has top-level transaction control", () => {
  const dir = new URL("../../packages/db/supabase/migrations/", import.meta.url);
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql"))) {
    assert.deepEqual(transactionControl(readFileSync(new URL(f, dir), "utf8")), [], f);
  }
});

test("plan: an unrecorded file with top-level transaction control stops everything", () => {
  const texts = { "0007_tabs": "begin;\ncreate table tabs (x int);\ncommit;\n", "0008_more": "create table more (x int);\n" };
  const r = plan(migrationStems([...DEV_FILES, "0007_tabs.sql", "0008_more.sql"]), STAGING_ROWS, { texts });
  assert.deepEqual(r.pending, []);
  assert.deepEqual(r.wouldApply, ["0007_tabs", "0008_more"]);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0], /0007_tabs has top-level transaction control \(`begin`, `commit`\)/);
  // A plpgsql body is fine, and a file already recorded isn't checked (it never runs again).
  const ok = plan(migrationStems([...DEV_FILES, "0007_tabs.sql"]), STAGING_ROWS, {
    texts: { "0001_tournaments": "begin; commit;", "0007_tabs": "do $$ begin perform 1; end $$;" },
  });
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.pending, ["0007_tabs"]);
});

test("migrationStems: two repo files sharing a number stop everything, before staging is compared", () => {
  assert.throws(() => migrationStems([...DEV_FILES, "0007_save_matches.sql", "0007_team_signups.sql"]), /used twice: 0007/);
});

test("nextVersions: one second apart, always after the latest recorded version", () => {
  const now = new Date(Date.UTC(2026, 11, 14, 12, 0, 0));
  assert.equal(stamp(now), "20261214120000");
  assert.deepEqual(nextVersions(now, ["20261210120000"], 2), ["20261214120000", "20261214120001"]);
  // A recorded version in the future (clock skew, a hand-typed version) is stepped over.
  assert.deepEqual(nextVersions(now, ["20261214120005", "junk", null], 2), ["20261214120006", "20261214120007"]);
  assert.deepEqual(nextVersions(now, [], 0), []);
});

test("wrapperSql: guards, runs the file and records its exact text", () => {
  const text = "create table t (x text default 'it''s');\n-- $$ \\ ok\n";
  const sql = wrapperSql({ path: "/w/m/0007_tabs.sql", name: "0007_tabs", version: "20261214120000", text });
  assert.match(sql, /^\\set ON_ERROR_STOP on/);
  assert.match(sql, /lock table supabase_migrations\.schema_migrations/);
  assert.match(sql, /where name = '0007_tabs'\) then\s+raise exception/);
  assert.match(sql, /\\i '\/w\/m\/0007_tabs\.sql'/);
  const b64 = /decode\('([A-Za-z0-9+/=]+)', 'base64'\)/.exec(sql)[1];
  assert.equal(Buffer.from(b64, "base64").toString("utf8"), text);
  assert.ok(sql.indexOf("raise exception") < sql.indexOf("\\i ") && sql.indexOf("\\i ") < sql.indexOf("insert into"));
});

test("wrapperSql: refuses names, versions and paths that could break out of the script", () => {
  const ok = { path: "/w/0007_a.sql", name: "0007_a", version: "20261214120000", text: "" };
  assert.throws(() => wrapperSql({ ...ok, name: "0007_a'; drop table x; --" }));
  assert.throws(() => wrapperSql({ ...ok, version: "1 or 1=1" }));
  assert.throws(() => wrapperSql({ ...ok, path: "/w/it's.sql" }));
});

test("summary: names only, and says when it's a dry run", () => {
  const r = plan(migrationStems([...DEV_FILES, "0007_tabs.sql"]), STAGING_ROWS);
  const dry = summary(r, { dryRun: true });
  assert.match(dry, /dry run: nothing applied/);
  assert.match(dry, /Would apply after merge to dev[^]*`0007_tabs`/);
  assert.match(dry, /0001_tournaments_rerun_156/);
  assert.match(summary(plan(migrationStems(DEV_FILES), STAGING_ROWS), { dryRun: false }), /To apply now[^]*- none/);
  const stopped = summary(plan(migrationStems([...DEV_FILES, "0007_tabs.sql"]), [...STAGING_ROWS, { version: "20261215000000", name: "0007_x" }]), { dryRun: false });
  assert.match(stopped, /Stopped before applying anything/);
  assert.doesNotMatch(stopped, /To apply now/);
});

test("summary: says when files go in below staging's highest number, and splits re-runs from applied-ahead names", () => {
  const text = summary(plan(migrationStems([...DEV_FILES, ...OPEN_PR_FILES]), STAGING_ROWS_0012), { dryRun: true });
  assert.match(text, /Would apply after merge to dev, in order:\*\*\n\n- `0007_save_matches`\n- `0008_tournaments_grants`/);
  assert.match(text, /5 of these are numbered below staging's highest recorded number \(0012\)/);
  assert.match(text, /applied ahead of its pull request[^]*`0012_server_role`/);
  assert.match(text, /Re-runs recorded on staging[^]*`0001_tournaments_rerun_156`/);
  assert.doesNotMatch(summary(plan(migrationStems(DEV_FILES), STAGING_ROWS_0012), { dryRun: true }), /numbered below/);
});

test("normaliseSql: ignores comments, semicolons and whitespace, keeps quoted strings", () => {
  const a = "-- header\ncreate table t (\n  x text default 'a -- b; c'  /* note */\n);\n\ncreate function f() returns int language sql as $$ select 1; $$;\n";
  const b = "create table t ( x text default 'a -- b; c' )\ncreate function f() returns int language sql as $$ select 1; $$";
  assert.equal(normaliseSql(a), normaliseSql(b));
  assert.equal(normaliseSql(a).includes("'a -- b; c'"), true, "a quoted -- or ; is text, not a comment or a break");
  assert.notEqual(normaliseSql("select 'a';"), normaliseSql("select 'b';"));
  assert.notEqual(normaliseSql("create function f() as $body$ select 1 $body$"), normaliseSql("create function f() as $body$ select 2 $body$"));
  assert.equal(normaliseSql("/* outer /* nested */ still comment */ select 1"), "select1");
  assert.equal(normaliseSql("select E'it\\'s -- here'"), "selectE'it\\'s -- here'");
  assert.equal(normaliseSql("select 'it''s -- here'"), "select'it''s -- here'");
  assert.notEqual(normaliseSql("select 'a  b'"), normaliseSql("select 'a b'"), "whitespace inside a string counts");
  // A function body split at its semicolons, as a statement splitter may store it, still matches.
  const body = "create function f() returns void language plpgsql as $$\nbegin\n  perform 1; -- one\n  perform 2;\nend;\n$$;\n";
  assert.equal(normaliseSql(body.split(/;\s*\n/).join("\n;\n")), normaliseSql(body));
  assert.notEqual(normaliseSql(body.replace("perform 2", "perform 3")), normaliseSql(body));
});

test("compareStatements: md5 for the apply job's rows, normalised text for the connector's, unknown with none", () => {
  const file = "-- 0007\ncreate table a (x int);\ncreate index on a (x);\n";
  assert.deepEqual(compareStatements([file], file), { result: "same", method: "md5" });
  // Split into statements, comments and semicolons gone, as the Supabase connector or CLI may store it.
  assert.deepEqual(compareStatements(["create table a (x int)", "create index on a (x)"], file), { result: "same", method: "normalised" });
  assert.deepEqual(compareStatements(["create table a (x bigint)", "create index on a (x)"], file), { result: "differs", method: "normalised" });
  assert.deepEqual(compareStatements([file + "alter table a add column y int;\n"], file), { result: "differs", method: "normalised" });
  assert.deepEqual(compareStatements(null, file), { result: "unknown", method: "none" });
  assert.deepEqual(compareStatements([], file), { result: "unknown", method: "none" });
});

const filesOf = (texts) => Object.entries(texts).map(([stem, text]) => ({ stem, text }));

test("drift: no drift when every file is recorded with its own text; 0012 ahead is a warning, re-runs listed only", () => {
  const files = filesOf({ "0001_tournaments": "create table t (x int);\n", "0002_signups": "create table s (y int);\n" });
  const rows = [
    { version: "20261210120000", name: "0001_tournaments", statements: ["create table t (x int)"] },
    { version: "20261210120100", name: "0002_signups", statements: ["create table s (y int);\n"] },
    { version: "20261213100000", name: "0001_tournaments_rerun_156", statements: ["create table t (x int);"] },
    { version: "20261214052500", name: "0012_server_role", statements: ["create role runout_server"] },
  ];
  const d = drift(files, rows);
  assert.deepEqual(d.failures, []);
  assert.deepEqual(d.ahead, ["0012_server_role"]);
  assert.deepEqual(d.reruns, ["0001_tournaments_rerun_156"]);
  // The re-run is the newest row for 0001 and holds the same SQL, so the older row is not drift either.
  assert.deepEqual(d.differs, []);
  assert.deepEqual(
    d.comparisons.map((c) => [c.name, c.method, c.current]),
    [["0001_tournaments", "normalised", false], ["0001_tournaments_rerun_156", "normalised", true], ["0002_signups", "md5", true]],
  );
  const text = driftSummary(d);
  assert.match(text, /Warning: recorded on staging with no file on dev[^]*`0012_server_role`/);
  assert.match(text, /\| `0001_tournaments` \| `0001_tournaments` \| 20261210120000 \| same \| normalised text \(md5 differed\) \|/);
  assert.match(text, /\| `0002_signups` \| `0002_signups` \(newest\) \| 20261210120100 \| same \| md5 of the raw text \|/);
  assert.doesNotMatch(text, /Failure/);
});

test("drift: a file on dev that staging hasn't recorded is a failure", () => {
  const d = drift(filesOf({ "0001_tournaments": "x;", "0007_save_matches": "y;" }), [{ version: "1", name: "0001_tournaments", statements: ["x;"] }]);
  assert.equal(d.failures.length, 1);
  assert.match(d.failures[0], /0007_save_matches is on dev but staging hasn't recorded it/);
  assert.match(driftSummary(d), /Failure: staging is behind dev/);
});

test("drift: a changed applied file (like #131 editing 0001) warns, naming the row's version", () => {
  const d = drift(
    filesOf({ "0001_tournaments": "create table t (x int);\nalter table t add column status text;\n" }),
    [
      { version: "20261210120000", name: "0001_tournaments", statements: ["create table t (x int);\n"] },
      { version: "20261210120001", name: "0001_tournaments", statements: null },
    ],
  );
  assert.deepEqual(d.failures, []);
  // The newest row stored nothing, so it can't be compared; the older differing row is superseded.
  assert.deepEqual(d.unknown.map((c) => c.version), ["20261210120001"]);
  assert.deepEqual(d.differs, []);
  assert.deepEqual(d.superseded.map((c) => c.version), ["20261210120000"]);
  const text = driftSummary(d);
  assert.match(text, /no statements stored[^]*`0001_tournaments` \(newest row: `0001_tournaments`, version 20261210120001\)/);
  assert.match(text, /Superseded rows[^]*`0001_tournaments` \(version 20261210120000\)/);
  // With only the old row, the edit is a warning.
  const one = drift(filesOf({ "0001_tournaments": "create table t (x int);\nalter table t add column status text;\n" }), [
    { version: "20261210120000", name: "0001_tournaments", statements: ["create table t (x int);\n"] },
  ]);
  assert.deepEqual(one.differs.map((c) => c.version), ["20261210120000"]);
  assert.match(driftSummary(one), /stored statements differ from the file on dev[^]*`0001_tournaments` \(newest row: `0001_tournaments`, version 20261210120000\)/);
});

test("drift: staging's Dec 13 shape: 0001 and 0002 changed by #176 after they were applied, then re-run", () => {
  const before = "create function save() as $$ select 1 $$;\n";
  const after = "create function save() as $$ select 1 where key is not null $$;\n";
  const rows = [
    { version: "20261213151344", name: "0001_tournaments", statements: [before] },
    { version: "20261213161205", name: "0002_signups", statements: [before] },
    { version: "20261213213046", name: "0002_signups", statements: [before] },
    { version: "20261214001000", name: "0001_tournaments_rerun_156", statements: [after] },
    { version: "20261214001100", name: "0002_signups_rerun_156", statements: [after] },
  ];
  const d = drift(filesOf({ "0001_tournaments": after, "0002_signups": after }), rows);
  assert.deepEqual(d.differs, []);
  assert.deepEqual(d.superseded.map((c) => c.version), ["20261213151344", "20261213161205", "20261213213046"]);
  // Had the re-run stored something else (only the fix, say), the newest row would differ and warn.
  const partial = rows.map((r) => (r.name === "0001_tournaments_rerun_156" ? { ...r, statements: ["create function save() ..."] } : r));
  assert.deepEqual(drift(filesOf({ "0001_tournaments": after, "0002_signups": after }), partial).differs.map((c) => c.name), ["0001_tournaments_rerun_156"]);
});

test("drift: a nameless row is a failure, and an empty history is all failures", () => {
  assert.match(drift(filesOf({ "0001_a": "x" }), [{ version: "1", name: "0001_a", statements: ["x"] }, { version: "2", name: null }]).failures.join(), /no name/);
  assert.equal(drift(filesOf({ "0001_a": "x", "0002_b": "y" }), []).failures.length, 2);
});

test("drift: on a pull request, files staging lacks are what the merge applies: listed, never a failure", () => {
  const files = filesOf({ "0001_tournaments": "create table t (x int);\nalter table t add column s text;\n", "0007_save_matches": "y;" });
  const rows = [
    { version: "20261210120000", name: "0001_tournaments", statements: ["create table t (x int);\n"] },
    { version: "20261214052500", name: "0012_server_role", statements: ["create role r"] },
  ];
  const d = drift(files, rows, { pullRequest: true });
  assert.deepEqual(d.failures, []);
  assert.deepEqual(d.unrecorded, ["0007_save_matches"]);
  assert.deepEqual(d.differs.map((c) => c.stem), ["0001_tournaments"]);
  const text = driftSummary(d);
  assert.match(text, /this branch's files; information only/);
  assert.match(text, /Not on staging yet[^]*`0007_save_matches`/);
  assert.match(text, /differ from the file on this branch[^]*`0001_tournaments`/);
  assert.doesNotMatch(text, /Failure/);
  assert.equal(drift(files, [...rows, { version: "3", name: null }], { pullRequest: true }).failures.length, 0);
});

test("drift SQL: read-only session and transaction, rolled back, writes nothing", () => {
  assert.match(DRIFT_SQL, /set default_transaction_read_only = on;\nbegin transaction read only;/);
  assert.match(DRIFT_SQL, /rollback;\s*$/);
  assert.doesNotMatch(DRIFT_SQL, /\b(insert|update|delete|create|alter|drop)\b/i);
});

test("read and ensure SQL: the read can't write, and the history table is only created if missing", () => {
  assert.match(READ_SQL, /set default_transaction_read_only = on;\nbegin transaction read only;/);
  assert.match(READ_SQL, /rollback;\s*$/);
  assert.doesNotMatch(READ_SQL, /\b(insert|update|delete|create|alter|drop)\b/i);
  assert.match(ENSURE_SQL, /create table if not exists supabase_migrations\.schema_migrations \(version text not null primary key\)/);
  assert.doesNotMatch(ENSURE_SQL, /\bdrop\b/i);
});
