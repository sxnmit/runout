import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import test from "node:test";
import {
  ENSURE_SQL,
  LIVE_REF,
  READ_SQL,
  STAGING_REF,
  checkUrl,
  migrationStems,
  nextVersions,
  plan,
  secretParts,
  stamp,
  summary,
  wrapperSql,
} from "./staging-migrations.mjs";

const pooler = (user, host = "aws-0-ca-central-1.pooler.supabase.com", extra = "") =>
  `postgresql://${user}:s3cret-pass@${host}:5432/postgres${extra}`;

// Staging's history as Supabase's apply_migration recorded it on Dec 14.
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
});

test("plan: a new file above the highest recorded number is pending, in order", () => {
  const r = plan(migrationStems([...DEV_FILES, "0008_team_signups.sql", "0007_save_match_rows.sql"]), STAGING_ROWS);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.pending, ["0007_save_match_rows", "0008_team_signups"]);
});

test("plan: a file whose name staging doesn't know, at or below its highest number, fails closed", () => {
  // e.g. 0004 renamed after it was applied: re-running the old SQL would be wrong.
  const files = DEV_FILES.map((f) => (f === "0004_matches_games.sql" ? "0004_matches_and_games.sql" : f));
  const r = plan(migrationStems(files), STAGING_ROWS);
  assert.deepEqual(r.pending, []);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0], /0004_matches_and_games is not recorded/);
});

test("plan: a clash with a migration applied by hand at the same number fails closed and applies nothing", () => {
  const rows = [...STAGING_ROWS, { version: "20261215000000", name: "0007_from_an_unmerged_branch" }];
  const r = plan(migrationStems([...DEV_FILES, "0007_tabs.sql", "0008_next.sql"]), rows);
  assert.deepEqual(r.pending, [], "nothing at all is applied while one file clashes");
  assert.deepEqual(r.wouldApply, ["0008_next"]);
  assert.match(r.errors.join("\n"), /0007_tabs/);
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

test("read and ensure SQL: the read can't write, and the history table is only created if missing", () => {
  assert.match(READ_SQL, /set default_transaction_read_only = on;\nbegin transaction read only;/);
  assert.match(READ_SQL, /rollback;\s*$/);
  assert.doesNotMatch(READ_SQL, /\b(insert|update|delete|create|alter|drop)\b/i);
  assert.match(ENSURE_SQL, /create table if not exists supabase_migrations\.schema_migrations \(version text not null primary key\)/);
  assert.doesNotMatch(ENSURE_SQL, /\bdrop\b/i);
});
