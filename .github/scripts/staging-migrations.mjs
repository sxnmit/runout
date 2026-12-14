// Applies merged migrations to the staging database (runout_local) from GitHub Actions.
// Run by .github/workflows/staging-migrations.yml; no packages, only Node.
//
//   node staging-migrations.mjs guard
//       Refuses unless STAGING_DATABASE_URL is a Postgres URL for staging and never live.
//       Prints nothing about the URL itself.
//   node staging-migrations.mjs sql read|ensure > file.sql
//       Prints the read-only query that lists staging's recorded migrations as JSON, or the
//       statements that create Supabase's history table when it's missing (apply job only).
//   node staging-migrations.mjs plan <migrations dir> <recorded.json> <out dir> [--dry-run]
//       Compares the migration files with the rows in supabase_migrations.schema_migrations
//       (recorded.json, from the workflow's read-only query) and decides which files are pending.
//       Writes the plan to the job summary. Without --dry-run, also writes one wrapper script per
//       pending file into <out dir> (0001.sql, 0002.sql, ...) that runs the file and records it,
//       for the workflow to run in order with `psql --single-transaction`. Exits 1 when the files
//       and staging's history don't line up, so nothing is applied on a guess.
//
// "Applied" is decided by NAME (the file name without .sql, e.g. 0006_venue_sessions), not by
// version: staging's versions are timestamps written by whoever applied each migration, and some
// files were applied more than once under different versions or names.
// Everything above main() is pure and tested in staging-migrations.test.mjs.

import { appendFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

/** Supabase project ids. Staging is ours (decision 0009); live is never touched from here. */
export const STAGING_REF = "wqctskqgnrhqljthjxus";
export const LIVE_REF = "bjoxyyokiughtvhoiijn";

/**
 * Lists staging's recorded migrations as one line of JSON, [{ version, name }], inside a read-only
 * transaction on a read-only session, so it can't change anything even if it were edited to try.
 * A database with no history table yet reads as [].
 */
export const READ_SQL = `\\set ON_ERROR_STOP on
set default_transaction_read_only = on;
begin transaction read only;
select to_regclass('supabase_migrations.schema_migrations') is not null as has_table \\gset
\\if :has_table
select coalesce(json_agg(json_build_object('version', version, 'name', name) order by version), '[]'::json)
  from supabase_migrations.schema_migrations;
\\else
select '[]';
\\endif
rollback;
`;

/** The history table Supabase's CLI and apply_migration write, created only if missing (same columns the CLI adds). */
export const ENSURE_SQL = `\\set ON_ERROR_STOP on
set client_min_messages = warning;
create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (version text not null primary key);
alter table supabase_migrations.schema_migrations add column if not exists statements text[];
alter table supabase_migrations.schema_migrations add column if not exists name text;
`;

/** Same rule as migrationOrder in packages/db/src/local.ts: four digits, lower case. */
const FILE = /^(\d{4})_[a-z0-9_]+\.sql$/;
const SAFE_SSL = new Set(["require", "verify-ca", "verify-full"]);

/**
 * Whether a connection string may be used. Returns { ok: true } or { ok: false, reason }.
 * The reason never contains any part of the URL, so it is safe to print.
 */
export function checkUrl(url) {
  if (typeof url !== "string" || url.trim() === "") {
    return { ok: false, reason: "STAGING_DATABASE_URL is empty or not set." };
  }
  if (url.toLowerCase().includes(LIVE_REF)) {
    return { ok: false, reason: `The URL names the live Supabase project (${LIVE_REF}). This workflow only ever touches staging.` };
  }
  if (!url.toLowerCase().includes(STAGING_REF)) {
    return { ok: false, reason: `The URL does not name the staging Supabase project (${STAGING_REF}), so it can't be shown to be staging.` };
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, reason: "The URL can't be parsed as a postgresql:// connection string." };
  }
  if (parsed.protocol !== "postgresql:" && parsed.protocol !== "postgres:") {
    return { ok: false, reason: "The URL must start with postgresql:// or postgres://." };
  }
  // The project id has to be in the parts that pick the database, not only in the password or a
  // query parameter: the session pooler's user is postgres.<ref>, a direct host is db.<ref>.supabase.co.
  const where = `${decodeURIComponent(parsed.username)}@${parsed.hostname}`.toLowerCase();
  if (!where.includes(STAGING_REF)) {
    return { ok: false, reason: `Neither the user nor the host names the staging project (${STAGING_REF}).` };
  }
  const ssl = parsed.searchParams.get("sslmode");
  if (ssl !== null && !SAFE_SSL.has(ssl)) {
    return { ok: false, reason: `sslmode=${ssl} is too weak; use require (or leave it out, the workflow sets PGSSLMODE=require).` };
  }
  return { ok: true };
}

/** The parts of a URL to mask in the log beside the whole secret (GitHub masks only exact matches). */
export function secretParts(url) {
  try {
    const { password } = new URL(url);
    return [...new Set([password, decodeURIComponent(password)])].filter((p) => p.length >= 4);
  } catch {
    return [];
  }
}

/**
 * Migration file names (as listed in the folder) to their stems, in order.
 * Throws on a misnamed file or a number used twice, like migrationOrder does.
 */
export function migrationStems(files) {
  const visible = files.filter((f) => !f.startsWith("."));
  const misnamed = visible.filter((f) => !FILE.test(f));
  if (misnamed.length) throw new Error(`Migration files must be named like 0007_short_name.sql: ${misnamed.join(", ")}`);
  const sorted = [...visible].sort();
  const numbers = sorted.map((f) => f.slice(0, 4));
  const twice = numbers.filter((n, i) => numbers.indexOf(n) !== i);
  if (twice.length) throw new Error(`Migration number used twice: ${[...new Set(twice)].join(", ")}`);
  return sorted.map((f) => f.slice(0, -".sql".length));
}

const numberOf = (name) => {
  const m = /^(\d{4})_/.exec(name ?? "");
  return m ? Number(m[1]) : null;
};

/**
 * Decides what to apply. `stems` are the files (from migrationStems); `rows` are staging's
 * schema_migrations rows as { version, name }.
 *
 * - A file whose name is recorded is applied, whatever its version.
 * - A file whose name is not recorded is pending only when its number is above every number
 *   staging has recorded. Otherwise it fails closed: it is either an old migration recorded
 *   under another name (re-running it would be wrong) or a clash with something applied by hand.
 * - A row with no name fails closed: there's no telling which migration it is.
 * - Recorded names with no file (re-runs, hand-applied fixes) are listed, not a failure.
 */
export function plan(stems, rows) {
  const names = rows.map((r) => r.name);
  const recorded = new Set(names.filter((n) => typeof n === "string" && n !== ""));
  const nameless = names.length - names.filter((n) => typeof n === "string" && n !== "").length;
  const highest = Math.max(0, ...[...recorded].map(numberOf).filter((n) => n !== null));
  const applied = stems.filter((s) => recorded.has(s));
  const missing = stems.filter((s) => !recorded.has(s));
  const conflicts = missing.filter((s) => numberOf(s) <= highest);
  const pending = missing.filter((s) => numberOf(s) > highest);
  const extra = [...recorded].filter((n) => !stems.includes(n)).sort();
  const errors = [];
  if (nameless) {
    errors.push(`${nameless} row(s) in supabase_migrations.schema_migrations have no name, so it can't be told which migration they are. Name them on staging, then re-run.`);
  }
  for (const s of conflicts) {
    errors.push(
      `${s} is not recorded on staging, but staging has already recorded migration number ${String(highest).padStart(4, "0")}. ` +
        "It may be an old migration recorded under another name, or a clash with one applied by hand. " +
        "Nothing was applied. Check staging by hand and record it (or rename the file) before re-running.",
    );
  }
  return { applied, pending: errors.length ? [] : pending, wouldApply: pending, extra, highest, errors };
}

/** UTC yyyymmddhhmmss. */
export function stamp(date) {
  return date.toISOString().replace(/[-:T]/g, "").slice(0, 14);
}

/**
 * Versions for `count` new rows: timestamps from now, one second apart, always above every
 * timestamp version staging has (version is the primary key, and two files can apply in one second).
 */
export function nextVersions(now, recordedVersions, count) {
  const fromStamp = (s) =>
    new Date(Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12), +s.slice(12, 14)));
  const latest = recordedVersions.filter((v) => /^\d{14}$/.test(v ?? "")).sort().at(-1);
  let t = now.getTime();
  if (latest) t = Math.max(t, fromStamp(latest).getTime() + 1000);
  return Array.from({ length: count }, (_, i) => stamp(new Date(t + i * 1000)));
}

/**
 * The script psql runs for one migration, inside `--single-transaction`: lock the history table,
 * refuse if the name got recorded meanwhile, run the file, record it with the file's exact text
 * (so an md5 of statements[1] matches the file). The text goes in as base64, so no quoting can break it.
 */
export function wrapperSql({ path, name, version, text }) {
  if (!/^\d{4}_[a-z0-9_]+$/.test(name)) throw new Error(`Unexpected migration name: ${name}`);
  if (!/^\d{14}$/.test(version)) throw new Error(`Unexpected version: ${version}`);
  if (/['\n\r\\]/.test(path)) throw new Error("Migration path has a character psql can't take in \\i");
  const b64 = Buffer.from(text, "utf8").toString("base64");
  return [
    "\\set ON_ERROR_STOP on",
    "set client_min_messages = warning;",
    "lock table supabase_migrations.schema_migrations in share row exclusive mode;",
    `do $guard$ begin
  if exists (select 1 from supabase_migrations.schema_migrations where name = '${name}') then
    raise exception 'staging already records ${name}; another run applied it first';
  end if;
end $guard$;`,
    `\\i '${path}'`,
    "insert into supabase_migrations.schema_migrations (version, name, statements)",
    `values ('${version}', '${name}', array[convert_from(decode('${b64}', 'base64'), 'UTF8')]);`,
    "",
  ].join("\n");
}

/** The job summary, names only. */
export function summary(result, { dryRun }) {
  const list = (xs) => (xs.length ? xs.map((x) => `- \`${x}\``).join("\n") : "- none");
  const lines = [`## Staging migrations${dryRun ? " (dry run: nothing applied)" : ""}`, ""];
  if (result.errors.length) {
    lines.push("**Stopped before applying anything:**", "", ...result.errors.map((e) => `- ${e}`), "");
  }
  lines.push(
    result.errors.length
      ? "**Would apply once that is fixed, in order:**"
      : dryRun
        ? "**Would apply after merge to dev, in order:**"
        : "**To apply now, in order:**",
    "",
    list(result.wouldApply),
    "",
    `**Already on staging:** ${result.applied.length} file(s), highest recorded number ${String(result.highest).padStart(4, "0")}.`,
    "",
  );
  if (result.extra.length) lines.push("**Recorded on staging with no file on this branch** (re-runs or hand-applied; not a failure):", "", list(result.extra), "");
  return lines.join("\n");
}

function main(argv) {
  const [command, ...args] = argv;
  if (command === "guard") {
    const url = process.env.STAGING_DATABASE_URL;
    for (const part of secretParts(url ?? "")) console.log(`::add-mask::${part}`);
    const check = checkUrl(url);
    if (!check.ok) {
      console.log(`::error::${check.reason}`);
      process.exit(1);
    }
    console.log("The database URL names staging and not live.");
    return;
  }
  if (command === "sql") {
    const which = { read: READ_SQL, ensure: ENSURE_SQL }[args[0]];
    if (!which) throw new Error("sql takes read or ensure");
    process.stdout.write(which);
    return;
  }
  if (command === "plan") {
    const [dir, recordedPath, outDir] = args;
    const dryRun = args.includes("--dry-run");
    const rows = JSON.parse(readFileSync(recordedPath, "utf8"));
    const stems = migrationStems(readdirSync(dir));
    const result = plan(stems, rows);
    const text = summary(result, { dryRun });
    console.log(text);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + "\n");
    if (result.errors.length) {
      for (const e of result.errors) console.log(`::error::${e}`);
      process.exit(1);
    }
    if (dryRun) return;
    mkdirSync(outDir, { recursive: true });
    const versions = nextVersions(new Date(), rows.map((r) => r.version), result.pending.length);
    result.pending.forEach((name, i) => {
      const path = resolve(dir, `${name}.sql`);
      const sql = wrapperSql({ path, name, version: versions[i], text: readFileSync(path, "utf8") });
      writeFileSync(join(outDir, `${String(i + 1).padStart(4, "0")}.sql`), sql);
      writeFileSync(join(outDir, `${String(i + 1).padStart(4, "0")}.name`), name);
    });
    return;
  }
  console.error("usage: staging-migrations.mjs guard | sql read|ensure | plan <migrations dir> <recorded.json> <out dir> [--dry-run]");
  process.exit(2);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main(process.argv.slice(2));
