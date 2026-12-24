// Applies merged migrations to the staging database (runout_local) from GitHub Actions.
// Run by .github/workflows/staging-migrations.yml; no packages, only Node.
//
//   node staging-migrations.mjs guard
//       Refuses unless STAGING_DATABASE_URL is a Postgres URL for staging and never live.
//       Prints nothing about the URL itself.
//   node staging-migrations.mjs sql read|drift|ensure > file.sql
//       Prints a read-only query that lists staging's recorded migrations as JSON (read: names and
//       versions; drift: the whole rows, stored statements included), or the statements that create
//       Supabase's history table when it's missing (apply job only).
//   node staging-migrations.mjs plan <migrations dir> <recorded.json> <out dir> [--dry-run]
//       Compares the migration files with the rows in supabase_migrations.schema_migrations
//       (recorded.json, from the workflow's read-only query) and decides which files are pending.
//       Writes the plan to the job summary. Without --dry-run, also writes one wrapper script per
//       pending file into <out dir> (0001.sql, 0002.sql, ...) that runs the file and records it,
//       for the workflow to run in order with `psql --single-transaction`. Exits 1 when the files
//       and staging's history clash, so nothing is applied on a guess.
//   node staging-migrations.mjs drift <migrations dir> <rows.json> [--pull-request]
//       The daily drift check (staging-drift.yml): writes to the job summary which files staging
//       hasn't recorded (exit 1), which recorded names have no file, and which recorded statements
//       differ from the file (warnings). With --pull-request (the dry run), it reports against the
//       branch's files for information and never fails: a pull request that edits an applied file
//       sees the warning in its own checks.
//
// "Applied" is decided by NAME (the file name without .sql, e.g. 0006_venue_sessions), not by
// version: staging's versions are timestamps written by whoever applied each migration, and some
// files were applied more than once under different versions or names.
//
// Order: every unrecorded file is applied, in number order, even when staging already records a
// higher number. Staging may run a migration ahead of its pull request (0012_server_role went on
// Dec 14 while 0007 to 0011 were still in open pull requests); the push job then skips it by name.
// It stops only on a real clash: an unrecorded file whose number staging already records under a
// different name (re-runs named `<file>_rerun_<n>`, like 0001_tournaments_rerun_156, aside), or an
// unrecorded file with top-level BEGIN/COMMIT/ROLLBACK/END/START TRANSACTION.
//
// Everything above main() is pure and tested in staging-migrations.test.mjs.

import { createHash } from "node:crypto";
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

/**
 * The drift check's read: every column of every history row (version, name, statements and
 * whatever else Supabase added), as one line of JSON, in the same read-only session and
 * transaction as READ_SQL. to_jsonb(row) keeps it working if a column is missing.
 */
export const DRIFT_SQL = `\\set ON_ERROR_STOP on
set default_transaction_read_only = on;
begin transaction read only;
select to_regclass('supabase_migrations.schema_migrations') is not null as has_table \\gset
\\if :has_table
select coalesce(jsonb_agg(to_jsonb(m) order by m.version), '[]'::jsonb)
  from supabase_migrations.schema_migrations m;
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
/** libpq URL parameters that choose where to connect (or where a password comes from), refused outright. */
const REFUSED_PARAMS = new Set(["host", "hostaddr", "service", "passfile"]);

/**
 * Whether a connection string may be used. Returns { ok: true } or { ok: false, reason }.
 * The reason never contains any part of the URL, so it is safe to print.
 */
export function checkUrl(url) {
  if (typeof url !== "string" || url.trim() === "") {
    return { ok: false, reason: "STAGING_DATABASE_URL is empty or not set." };
  }
  // libpq decodes percent-encoding in every part of the URL, so the ref checks run on the decoded
  // text too: %62joxy... is still live.
  let decoded;
  try {
    decoded = decodeURIComponent(url);
  } catch {
    return { ok: false, reason: "The URL has a broken percent-encoding, so it can't be checked." };
  }
  if (url.toLowerCase().includes(LIVE_REF) || decoded.toLowerCase().includes(LIVE_REF)) {
    return { ok: false, reason: `The URL names the live Supabase project (${LIVE_REF}). This workflow only ever touches staging.` };
  }
  if (!decoded.toLowerCase().includes(STAGING_REF)) {
    return { ok: false, reason: `The URL does not name the staging Supabase project (${STAGING_REF}), so it can't be shown to be staging.` };
  }
  // libpq takes a comma-separated host list (host1,host2) and tries each: only one host may be named.
  const authority = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/([^/?#]*)/.exec(url)?.[1] ?? "";
  const hostPart = authority.slice(authority.lastIndexOf("@") + 1);
  let hostDecoded = hostPart;
  try {
    hostDecoded = decodeURIComponent(hostPart);
  } catch {
    /* refused above already */
  }
  if (hostPart.includes(",") || hostDecoded.includes(",")) {
    return { ok: false, reason: "The URL lists more than one host. Name the one staging host only." };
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
  // Query parameters that would point the connection somewhere other than the host checked below.
  const overrides = [...parsed.searchParams.keys()].filter((k) => REFUSED_PARAMS.has(k.trim().toLowerCase()));
  if (overrides.length) {
    return { ok: false, reason: `The URL sets ${[...new Set(overrides.map((k) => k.trim().toLowerCase()))].join(", ")} as a parameter, which could connect somewhere other than its host. Remove it.` };
  }
  // The project id has to be in the parts that pick the database, not only in the password or a
  // query parameter: the session pooler's user is postgres.<ref>, a direct host is db.<ref>.supabase.co.
  const where = `${decodeURIComponent(parsed.username)}@${hostDecoded}`.toLowerCase();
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

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Whether a recorded name is a re-run of a file: exactly the file's stem, then `_rerun_` and a
 * number, e.g. 0001_tournaments_rerun_156 for 0001_tournaments. Nothing looser: a recorded
 * 0004_matches_games beside a file 0004_matches is a clash (renamed after applying), not a re-run.
 */
export const isRerunOf = (name, stem) =>
  typeof name === "string" && typeof stem === "string" && new RegExp(`^${escapeRegExp(stem)}_rerun_\\d+$`).test(name);

const pad = (n) => String(n).padStart(4, "0");
const named = (n) => typeof n === "string" && n !== "";

/**
 * Decides what to apply. `stems` are the files (from migrationStems, which already refuses two
 * files with one number); `rows` are staging's schema_migrations rows as { version, name }.
 *
 * - A file whose name is recorded is applied, whatever its version. So is a file whose only
 *   recorded row is a re-run of it (`<file>_rerun_<n>`): staging ran it, under that name.
 * - A file whose name is not recorded is pending, in number order, even when its number is below
 *   the highest recorded (a migration applied to staging ahead of its pull request is allowed).
 * - It fails closed on a real clash: an unrecorded file whose number staging already records under
 *   a different name. That is an old migration renamed after it was applied, or something applied
 *   by hand under the same number; running the file would be a guess. A recorded name of the form
 *   `<file>_rerun_<n>` (0001_tournaments_rerun_156 beside 0001_tournaments) is a known re-run, not a clash.
 * - A row with no name fails closed: there's no telling which migration it is.
 * - Recorded names with no file are listed, not a failure: re-runs, or applied ahead of a pull request.
 * - `texts` ({ stem: file text }, optional) lets it refuse an unrecorded file with top-level
 *   transaction control (transactionControl): the apply job's `--single-transaction` must hold.
 *   Recorded files are never run again, so they aren't checked.
 */
export function plan(stems, rows, { texts = {} } = {}) {
  const names = rows.map((r) => r.name);
  const recorded = new Set(names.filter(named));
  const nameless = names.length - names.filter(named).length;
  const highest = Math.max(0, ...[...recorded].map(numberOf).filter((n) => n !== null));
  const ran = (s) => recorded.has(s) || [...recorded].some((n) => isRerunOf(n, s));
  const applied = stems.filter(ran);
  const missing = stems.filter((s) => !ran(s));
  const clashes = missing
    .map((s) => ({ stem: s, with: [...recorded].filter((n) => numberOf(n) === numberOf(s) && !isRerunOf(n, s)).sort() }))
    .filter((c) => c.with.length);
  const extra = [...recorded].filter((n) => !stems.includes(n)).sort();
  const reruns = extra.filter((n) => stems.some((s) => isRerunOf(n, s)));
  const ahead = extra.filter((n) => !reruns.includes(n));
  const errors = [];
  if (nameless) {
    errors.push(`${nameless} row(s) in supabase_migrations.schema_migrations have no name, so it can't be told which migration they are. Name them on staging, then re-run.`);
  }
  for (const c of clashes) {
    errors.push(
      `${c.stem} is not recorded on staging, but staging already records migration number ${pad(numberOf(c.stem))} as ${c.with.map((n) => `\`${n}\``).join(", ")}. ` +
        "It may be an old migration renamed after it was applied, or a clash with one applied by hand. " +
        "Nothing was applied. Check staging by hand, then rename the file or fix staging's history before re-running.",
    );
  }
  for (const s of missing) {
    const found = typeof texts[s] === "string" ? transactionControl(texts[s]) : [];
    if (found.length) {
      errors.push(
        `${s} has top-level transaction control (${[...new Set(found)].map((w) => `\`${w}\``).join(", ")}). ` +
          "The apply job runs each file in one transaction with its history row, and a COMMIT or ROLLBACK in the file would break that. " +
          "Nothing was applied. Remove those statements from the file (a function's or DO block's begin ... end is fine).",
      );
    }
  }
  return { applied, pending: errors.length ? [] : missing, wouldApply: missing, extra, reruns, ahead, highest, errors };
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

const list = (xs) => (xs.length ? xs.map((x) => `- \`${x}\``).join("\n") : "- none");

/** The job summary, names only. */
export function summary(result, { dryRun }) {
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
  );
  const below = result.wouldApply.filter((s) => numberOf(s) < result.highest);
  if (below.length) {
    lines.push(
      `${below.length} of these ${below.length === 1 ? "is" : "are"} numbered below staging's highest recorded number (${pad(result.highest)}). ` +
        "That's allowed: staging ran a later migration ahead of its pull request. They still go in number order.",
      "",
    );
  }
  lines.push(`**Already on staging:** ${result.applied.length} file(s), highest recorded number ${pad(result.highest)}.`, "");
  if (result.ahead.length) {
    lines.push("**Recorded on staging with no file on this branch** (applied ahead of its pull request, or by hand; not a failure):", "", list(result.ahead), "");
  }
  if (result.reruns.length) lines.push("**Re-runs recorded on staging** (named `<file>_rerun_<n>`; not a failure):", "", list(result.reruns), "");
  return lines.join("\n");
}

const md5 = (text) => createHash("md5").update(text, "utf8").digest("hex");

/**
 * Walks SQL text and hands each piece to `emit(kind, text, extra)`: "code" (one character outside
 * quotes and comments), "comment" (a line comment or a nested block comment), "quoted" (a '...' string, E'...'
 * included, or a "..." identifier, quotes kept) and "dollar" (a dollar-quoted body; text is the
 * body, extra the tag). Shared by normaliseSql and transactionControl so both read SQL the same way.
 */
function scanSql(text, emit) {
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    const next = text[i + 1];
    if (c === "-" && next === "-") {
      const start = i;
      while (i < n && text[i] !== "\n") i++;
      emit("comment", text.slice(start, i));
    } else if (c === "/" && next === "*") {
      const start = i;
      let depth = 1;
      i += 2;
      while (i < n && depth > 0) {
        if (text[i] === "/" && text[i + 1] === "*") (depth++, (i += 2));
        else if (text[i] === "*" && text[i + 1] === "/") (depth--, (i += 2));
        else i++;
      }
      emit("comment", text.slice(start, i));
    } else if (c === "'" || c === '"') {
      // E'...' strings take backslash escapes; '' (or "") is an escaped quote either way.
      const backslash = c === "'" && /(^|[^A-Za-z0-9_])[eE]$/.test(text.slice(Math.max(0, i - 2), i));
      let j = i + 1;
      while (j < n) {
        if (backslash && text[j] === "\\") j += 2;
        else if (text[j] === c && text[j + 1] === c) j += 2;
        else if (text[j] === c) break;
        else j++;
      }
      emit("quoted", text.slice(i, j + 1));
      i = j + 1;
    } else if (c === "$" && /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.test(text.slice(i, i + 64))) {
      const tag = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(text.slice(i, i + 64))[0];
      const end = text.indexOf(tag, i + tag.length);
      emit("dollar", text.slice(i + tag.length, end === -1 ? n : end), tag);
      i = end === -1 ? n : end + tag.length;
    } else {
      emit("code", c);
      i++;
    }
  }
}

/**
 * SQL text reduced for comparison: outside quoted text, comments, semicolons and all whitespace are
 * dropped. Quoted strings and quoted identifiers are kept as they are, so a changed literal still
 * shows; a dollar-quoted body (a function) is reduced the same way inside its quotes, so a changed
 * body still shows but a body split at its semicolons (as a statement splitter may store it)
 * doesn't. Lenient on purpose: it is for a warning, never for deciding what to apply.
 */
export function normaliseSql(text) {
  let out = "";
  scanSql(text, (kind, chunk, tag) => {
    if (kind === "quoted") out += chunk;
    else if (kind === "dollar") out += tag + normaliseSql(chunk) + tag;
    else if (kind === "code" && chunk !== ";" && !/\s/.test(chunk)) out += chunk;
  });
  return out;
}

/**
 * Top-level transaction control in a migration file: statements that start with BEGIN, COMMIT,
 * ROLLBACK, ABORT, END or START TRANSACTION outside comments, quoted text and dollar-quoted bodies
 * (so a plpgsql function's or DO block's begin ... end is fine). The apply job runs each file with
 * `psql --single-transaction`; a COMMIT in the file would end that transaction early and leave the
 * rest, and the history row, outside it. Returns the offending statements' first words, in order.
 */
export function transactionControl(text) {
  let code = "";
  scanSql(text, (kind, chunk) => {
    if (kind === "code") code += chunk;
    else code += kind === "comment" ? " " : " x "; // a string or body is never a statement keyword
  });
  return code
    .split(";")
    .map((st) => st.trim())
    .map((st) => /^(?:start\s+transaction|begin|commit|rollback|abort|end)\b/i.exec(st)?.[0])
    .filter(Boolean)
    .map((w) => w.toLowerCase().replace(/\s+/g, " "));
}

/**
 * Compares the statements staging stored for a migration with the file.
 * Returns { result: "same" | "differs" | "unknown", method: "md5" | "normalised" | "none" }:
 * md5 when the stored text is one element that is byte for byte the file (how the apply job
 * records it); otherwise normalised text (rows the Supabase connector or CLI wrote may store the
 * SQL split into statements or reformatted). "unknown" when the row stored no statements.
 */
export function compareStatements(statements, fileText) {
  if (!Array.isArray(statements) || statements.length === 0 || statements.some((s) => typeof s !== "string")) {
    return { result: "unknown", method: "none" };
  }
  if (statements.length === 1 && md5(statements[0]) === md5(fileText)) return { result: "same", method: "md5" };
  const same = normaliseSql(statements.join("\n;\n")) === normaliseSql(fileText);
  return { result: same ? "same" : "differs", method: "normalised" };
}

/**
 * The drift check. `files` are [{ stem, text }] for the migrations on dev; `rows` are staging's
 * history rows ({ version, name, statements }). Returns:
 * - failures: files on dev staging hasn't recorded (the apply job should have run), rows with no name.
 * - ahead: recorded names with no file on dev and no file they re-run (applied ahead of a pull request, or by hand). Warning.
 * - reruns: recorded names of the form `<file>_rerun_<n>`. Listed only.
 * - comparisons: one per recorded row of a file on dev or of its re-runs, from compareStatements;
 *   `current` marks each file's newest such row, the one staging ran last.
 * - differs / unknown: newest rows that differ, or that couldn't be compared. Warnings.
 * - superseded: older rows that differ or couldn't be compared, with a newer row after them. Listed only.
 * With pullRequest (the dry run on a pull request, against the branch's files), unrecorded files are
 * what the merge would apply, so they are listed, not failures, and nothing fails.
 */
export function drift(files, rows, { pullRequest = false } = {}) {
  const stems = files.map((f) => f.stem);
  const p = plan(stems, rows);
  const comparisons = [];
  for (const f of files) {
    // The file's own rows and its re-runs, oldest first. The newest is what staging ran last for
    // this file, so it alone decides; an older row that differs was superseded (for example
    // 0001_tournaments before #176, re-run as 0001_tournaments_rerun_156 after it).
    const mine = rows
      .filter((r) => r.name === f.stem || isRerunOf(r.name, f.stem))
      .sort((a, b) => String(a.version).localeCompare(String(b.version)));
    mine.forEach((row, i) => {
      comparisons.push({ stem: f.stem, name: row.name, version: String(row.version), current: i === mine.length - 1, ...compareStatements(row.statements, f.text) });
    });
  }
  const nameless = rows.filter((r) => !named(r.name)).length;
  const failures = pullRequest
    ? []
    : p.wouldApply.map((s) => `${s} is on dev but staging hasn't recorded it. The \`Staging migrations\` apply job should have applied it: check its last run on dev.`);
  if (nameless && !pullRequest) failures.push(`${nameless} row(s) in supabase_migrations.schema_migrations have no name; the apply job stops until they're named.`);
  return {
    pullRequest,
    unrecorded: p.wouldApply,
    failures,
    ahead: p.ahead,
    reruns: p.reruns,
    comparisons,
    differs: comparisons.filter((c) => c.current && c.result === "differs"),
    unknown: comparisons.filter((c) => c.current && c.result === "unknown"),
    superseded: comparisons.filter((c) => !c.current && c.result !== "same"),
    files: stems.length,
    rows: rows.length,
  };
}

/** The drift check's job summary, names and versions only. */
export function driftSummary(d) {
  const where = d.pullRequest ? "this branch" : "dev";
  const lines = [
    `## Staging drift ${d.pullRequest ? "report (read-only, this branch's files; information only)" : "check (read-only)"}`,
    "",
    `Compared ${d.files} migration file(s) on ${where} with ${d.rows} row(s) in staging's \`supabase_migrations.schema_migrations\`.`,
    "",
  ];
  const ok = !d.unrecorded.length && !d.failures.length && !d.ahead.length && !d.differs.length && !d.unknown.length;
  if (ok) lines.push(`**No drift:** staging has recorded every file on ${where}, and each file's newest stored statements match it.`, "");
  if (d.pullRequest && d.unrecorded.length) lines.push("**Not on staging yet** (the merge applies them; see the plan above):", "", list(d.unrecorded), "");
  if (d.failures.length) lines.push("**Failure: staging is behind dev**", "", ...d.failures.map((f) => `- ${f}`), "");
  if (d.ahead.length) {
    lines.push(
      `**Warning: recorded on staging with no file on ${where}**`,
      "",
      "Applied ahead of its pull request (fine until that pull request merges; the apply job then skips it by name), or applied by hand. Check each one is expected:",
      "",
      list(d.ahead),
      "",
    );
  }
  if (d.differs.length) {
    lines.push(
      `**Warning: stored statements differ from the file on ${where}**`,
      "",
      "The file changed after staging applied it (the apply job never re-runs a recorded name), or staging was given different SQL. A change to an applied file needs a new migration to reach staging and live.",
      "",
      ...d.differs.map((c) => `- \`${c.stem}\` (newest row: \`${c.name}\`, version ${c.version})`),
      "",
    );
  }
  if (d.unknown.length) {
    lines.push("**Warning: no statements stored, so not compared**", "", ...d.unknown.map((c) => `- \`${c.stem}\` (newest row: \`${c.name}\`, version ${c.version})`), "");
  }
  if (d.superseded.length) {
    lines.push(
      "**Superseded rows** (they differ from the file, but a newer row for the same file comes after them; listed only):",
      "",
      ...d.superseded.map((c) => `- \`${c.name}\` (version ${c.version})`),
      "",
    );
  }
  if (d.reruns.length) lines.push("**Re-runs recorded on staging** (named `<file>_rerun_<n>`; listed only):", "", list(d.reruns), "");
  if (d.comparisons.length) {
    const word = { md5: "md5 of the raw text", normalised: "normalised text (md5 differed)", none: "none" };
    lines.push(
      "**Comparison used per recorded row:**",
      "",
      "| File | Row | Version | Result | Comparison |",
      "|---|---|---|---|---|",
      ...d.comparisons.map((c) => `| \`${c.stem}\` | \`${c.name}\`${c.current ? " (newest)" : ""} | ${c.version} | ${c.result} | ${word[c.method]} |`),
      "",
      "Each file is judged by its newest row, re-runs included. md5 means the stored text is byte for byte the file (how the apply job records it). Where it isn't (older rows came from the Supabase connector, which may store the SQL split or reformatted), comments, semicolons and whitespace outside quoted strings are ignored and the rest compared.",
      "",
    );
  }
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
    const which = { read: READ_SQL, drift: DRIFT_SQL, ensure: ENSURE_SQL }[args[0]];
    if (!which) throw new Error("sql takes read, drift or ensure");
    process.stdout.write(which);
    return;
  }
  if (command === "plan") {
    const [dir, recordedPath, outDir] = args;
    const dryRun = args.includes("--dry-run");
    const rows = JSON.parse(readFileSync(recordedPath, "utf8"));
    const stems = migrationStems(readdirSync(dir));
    const texts = Object.fromEntries(stems.map((s) => [s, readFileSync(join(dir, `${s}.sql`), "utf8")]));
    const result = plan(stems, rows, { texts });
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
  if (command === "drift") {
    const [dir, rowsPath] = args;
    const pullRequest = args.includes("--pull-request");
    const rows = JSON.parse(readFileSync(rowsPath, "utf8"));
    const files = migrationStems(readdirSync(dir)).map((stem) => ({ stem, text: readFileSync(join(dir, `${stem}.sql`), "utf8") }));
    const d = drift(files, rows, { pullRequest });
    const text = driftSummary(d);
    console.log(text);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + "\n");
    const where = pullRequest ? "this branch" : "dev";
    for (const name of d.ahead) console.log(`::warning::${name} is recorded on staging but has no file on ${where}.`);
    for (const c of d.differs) console.log(`::warning::${c.stem} (version ${c.version}): staging's stored statements differ from the file on ${where}.`);
    for (const c of d.unknown) console.log(`::warning::${c.stem} (version ${c.version}): no statements stored, not compared.`);
    for (const f of d.failures) console.log(`::error::${f}`);
    if (d.failures.length) process.exit(1);
    return;
  }
  console.error("usage: staging-migrations.mjs guard | sql read|drift|ensure | plan <migrations dir> <recorded.json> <out dir> [--dry-run] | drift <migrations dir> <rows.json> [--pull-request]");
  process.exit(2);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main(process.argv.slice(2));
